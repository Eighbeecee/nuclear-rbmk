#!/usr/bin/env node
/**
 * Two-browser check of shared sessions (M13): a host and a joiner in separate
 * browser profiles, connected over a real WebRTC data channel, first through
 * the relay (room code) and then by invitation codes.
 *
 *   npm run build && node scripts/e2e-session.mjs [--shots DIR]
 *
 * Needs Playwright with Chromium. Starts `vite preview` and the relay itself.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRelay } from '../server/relay.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const RBMK = pkg.name.includes('rbmk');
const APP = RBMK ? 'unit2-rbmk' : 'unit1-pwr';
/** The joiner's area, and what the manual trip is called in the event log. */
const AREA = 'Reactor and protection';
const TRIP = RBMK ? 'AZ-5 (emergency shutdown)' : 'Reactor trip';
const PORT = 4179;
const RELAY_PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}/`;
const RELAY = `http://127.0.0.1:${RELAY_PORT}`;

const relay = createRelay();
await new Promise((r) => relay.listen(RELAY_PORT, '127.0.0.1', r));
const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'pipe' });
await new Promise((resolve, reject) => {
  preview.stdout.on('data', (d) => String(d).includes(String(PORT)) && resolve());
  preview.on('exit', reject);
  setTimeout(resolve, 8000);
});

// Same machine, so local candidates are enough; plain local addresses instead of mDNS names.
const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

async function person(name, relayUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript(
    ([app, n, r]) => localStorage.setItem(`${app}.crew`, JSON.stringify({ name: n, relay: r, ice: '' })),
    [APP, name, relayUrl],
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => failures.push(`${name}: page error ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && console.log(`  [${name} console] ${m.text()}`));
  page.on('dialog', (d) => d.accept());
  return page;
}

const logText = (page) => page.locator('.log .log-list').innerText();

try {
  // ---------------------------------------------------------------- room code through the relay
  const host = await person('Sam', RELAY);
  await host.goto(BASE);
  await host.locator('.crew-btn').waitFor({ timeout: 30_000 });
  await host.locator('.crew-btn').click();
  await host.getByRole('button', { name: 'Start a session' }).click();
  await host.locator('.crew-room b').waitFor({ timeout: 10_000 });
  const room = (await host.locator('.crew-room b').innerText()).replace(/\s/g, '');
  check(/^[A-Z2-9]{6}$/.test(room), `host opened room ${room}`);

  const anna = await person('Anna', '');
  await anna.goto(`${BASE}?join=${room}&relay=${encodeURIComponent(RELAY)}`);
  await anna.getByText('Waiting for the host to let you in').waitFor({ timeout: 20_000 });
  check(true, 'joiner connected over WebRTC and is waiting');

  await host.getByRole('button', { name: 'Let in as operator' }).click();
  await anna.locator('.crew-btn').waitFor({ timeout: 15_000 });
  check((await anna.locator('.crew-btn').innerText()).includes("Sam's plant"), 'joiner sees the host’s plant');
  check(await anna.locator('.crew-locked').count() > 0, 'controls outside the joiner’s areas are locked');
  check(await anna.locator('.hdr-speed button').first().isDisabled(), 'joiner cannot change time');

  // Without an area, the rods refuse her.
  await anna.locator('.hdr-clock').click();
  await anna.keyboard.down('w');
  await anna.waitForTimeout(300);
  await anna.keyboard.up('w');
  check((await logText(anna)).includes('not yours'), 'joiner refused outside their area');

  // Give Anna the reactor area; the rod controls unlock.
  await host.locator('.crew-person', { hasText: 'Anna' }).getByLabel(AREA).check();
  await anna.waitForFunction(() => document.querySelector('.crew-btn')?.textContent?.includes('Reactor'));
  check(true, 'area assignment reached the joiner');

  // Anna acknowledges alarms with the keyboard (open to every operator) and trips the turbine? No: turbine is not hers.
  await anna.keyboard.press('a');
  await host.waitForFunction(() => document.querySelector('.log .log-list')?.textContent?.includes('Anna: Acknowledge alarms'), null, { timeout: 5000 });
  check(true, 'host’s event log names the joiner’s action');
  await anna.keyboard.press('Shift+X');
  await host.waitForFunction((t) => document.querySelector('.log .log-list')?.textContent?.includes(`Anna: ${t}`), TRIP, { timeout: 5000 });
  check(true, 'joiner tripped the reactor (open control)');

  // Both see the same plant time.
  const t1 = await host.locator('.hdr-clock').innerText();
  const t2 = await anna.locator('.hdr-clock').innerText();
  check(t1.slice(0, 8) === t2.slice(0, 8), `same plant time (${t1} / ${t2})`);
  if (shots) {
    if (!(await host.locator('.crew-overlay').isVisible())) await host.locator('.crew-btn').click();
    await host.waitForTimeout(300);
    await host.screenshot({ path: `${shots}/host-crew.png` });
    await host.locator('.crew-close').click();
    await anna.screenshot({ path: `${shots}/joiner.png` });
  }

  // Reconnect: Anna reloads and is let straight back in.
  await anna.reload();
  await anna.locator('.crew-btn').waitFor({ timeout: 20_000 });
  await anna.waitForFunction(() => document.querySelector('.crew-btn')?.textContent?.includes('Reactor'), null, { timeout: 10_000 });
  check(true, 'joiner reloaded and was let back in with the same areas');

  // Hand-over: the plant moves to Anna's computer, and Sam follows as a crew member.
  const simBefore = await host.locator('.hdr-clock').innerText();
  if (!(await host.locator('.crew-overlay').isVisible())) await host.locator('.crew-btn').click();
  await host.getByRole('button', { name: 'Hand over the plant' }).click();
  await anna.waitForFunction(() => document.querySelector('.crew-btn')?.textContent?.includes('Hosting'), null, { timeout: 20_000 });
  check(true, 'joiner took over the plant and is hosting');
  await host.waitForURL(/join=/, { timeout: 10_000 });
  await host.waitForFunction(() => document.querySelector('.crew-btn')?.textContent?.includes("Anna's plant"), null, { timeout: 30_000 });
  check(true, 'old host followed the plant and was let straight in');
  const simAfter = await anna.locator('.hdr-clock').innerText();
  check(simAfter >= simBefore, `plant continued from the hand-over (${simBefore} → ${simAfter})`);

  // ---------------------------------------------------------------- invitation codes, no relay
  const host2 = await person('Lee', '');
  await host2.goto(BASE);
  await host2.locator('.crew-btn').click();
  await host2.getByRole('button', { name: 'Start a session' }).click();
  await host2.getByRole('button', { name: 'Make an invitation code' }).click();
  await host2.waitForFunction(() => (document.querySelector('.crew-dialog textarea[readonly]')?.value ?? '').startsWith('U1I.'), null, { timeout: 10_000 });
  const invite = await host2.locator('.crew-dialog textarea[readonly]').inputValue();
  check(invite.length < 2500, `invitation code is ${invite.length} characters`);

  const ben = await person('Ben', '');
  await ben.goto(`${BASE}?join`);
  await ben.getByPlaceholder('Paste the invitation code from the host').fill(invite);
  await ben.getByRole('button', { name: 'Make my reply code' }).click();
  await ben.waitForFunction(() => (document.querySelectorAll('textarea[readonly]')[0]?.value ?? '').startsWith('U1R.'), null, { timeout: 10_000 });
  const reply = await ben.locator('textarea[readonly]').inputValue();
  await host2.getByPlaceholder('Paste their reply code here').fill(reply);
  await host2.getByRole('button', { name: 'Connect' }).click();
  await host2.getByRole('button', { name: 'as observer' }).click({ timeout: 15_000 });
  await ben.locator('.crew-btn').waitFor({ timeout: 15_000 });
  check((await ben.locator('.crew-btn').innerText()).includes('Observer'), 'invitation-code joiner admitted as observer');

  // The host ends the session: the joiner is told.
  await host2.getByRole('button', { name: 'End session' }).click();
  await ben.locator('.crew-banner').waitFor({ timeout: 10_000 });
  check((await ben.locator('.crew-banner').innerText()).includes('ended'), 'joiner told the session ended');
} catch (err) {
  failures.push(String(err));
  console.error(err);
} finally {
  await browser.close();
  preview.kill();
  relay.close();
}
console.log(failures.length ? `\n${failures.length} problem(s):\n- ${failures.join('\n- ')}` : '\nAll shared-session checks passed.');
process.exit(failures.length ? 1 : 0);
