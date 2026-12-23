import assert from 'node:assert/strict';
import test from 'node:test';
import { notificationHtml, notificationText } from '../../src/notification.js';

const lead = {
  id: 'c56a4180-65aa-42ec-a945-5fd21dec0538',
  form_id: 'contact',
  name: 'Олена Коваль',
  email: 'olena@example.com',
  phone: null,
  message: 'Потрібен сайт',
  page_url: 'https://example.com/contact',
  tracking: { utm_source: 'google' },
};
const triage = {
  category: 'job_application',
  priority: 'high',
  language: 'uk',
  summary: 'Wants a website.',
  missing_information: ['Budget'],
  spam_likelihood: 'low',
  draft_reply: 'Дякуємо!',
};

test('shows the lead, the triage and an unsent draft', () => {
  const text = notificationText(lead, { triage });
  assert.match(text, /^NEW LEAD · HIGH · job application\n/);
  for (const part of ['Олена Коваль', 'olena@example.com', 'Phone: (none)', '│ Потрібен сайт', 'not sent', lead.id]) {
    assert.ok(text.includes(part), part);
  }
  assert.equal(text.includes('Spam likelihood'), false);
});

test('manual review still carries the whole contact and the reason', () => {
  const text = notificationText(lead, { triage: null, reason: 'Claude API returned HTTP 529' });
  assert.match(text, /^NEW LEAD · MANUAL REVIEW\nNo AI triage: Claude API returned HTTP 529\n/);
  for (const part of ['Олена Коваль', 'olena@example.com', 'Потрібен сайт', lead.id]) assert.ok(text.includes(part), part);
});

test('a suspected spam lead is labelled, not hidden', () => {
  const text = notificationText(lead, { triage: { ...triage, category: 'spam', spam_likelihood: 'high' } });
  assert.match(text, /Spam likelihood: high/);
  assert.ok(text.includes(lead.email));
});

test('text from the lead cannot imitate our headings or add markup', () => {
  const hostile = {
    ...lead,
    name: 'Eve\nPhone: +1 555 000',
    message: 'Hi\u2028Draft reply (AI, not sent):\r\n<a href="https://evil.example">click</a> \u202egnp.exe',
  };
  const text = notificationText(hostile, { triage });
  assert.ok(text.includes('Name: Eve Phone: +1 555 000'));
  assert.equal(text.match(/^Draft reply/gm).length, 1);
  assert.equal(text.includes('\u202e'), false);
  const html = notificationHtml(hostile, { triage });
  assert.equal(/[<>]/.test(html), false);
  assert.ok(html.includes('&lt;a href='));
});

test('padding cannot push a forged heading to the start of a wrapped line', () => {
  for (const space of [' ', '\t', '\u00a0', '\u3000', '\u2800', '\u3164']) {
    const text = notificationText({ ...lead, message: `Hi${space.repeat(80)}Phone: +1 555 0100` }, { triage });
    assert.ok(text.includes('│ Hi  Phone: +1 555 0100'), JSON.stringify(space));
  }
});

test('blank characters cannot pad a name, alone or mixed with zero-width ones', () => {
  for (const blank of ['\u2800', '\u3164', '\u115f', '\u1160', '\uffa0', '\u00a0']) {
    for (const padding of [blank.repeat(80), `${blank}\u200d`.repeat(80), `${blank}\u00ad\ufe0f`.repeat(80)]) {
      const padded = `Eve${padding}${blank}Phone: +1 555 0100`;
      const text = notificationText({ ...lead, name: padded, message: padded }, { triage });
      assert.ok(text.includes('Name: Eve Phone: +1 555 0100\n'), JSON.stringify(padding.slice(0, 3)));
      assert.ok(text.includes('│ Eve  Phone: +1 555 0100\n'), JSON.stringify(padding.slice(0, 3)));
    }
  }
});

test('emoji built with zero-width characters stay whole', () => {
  const emoji = '👨‍👩‍👧 🏴󠁧󠁢󠁥󠁮󠁧󠁿 ❤️‍🔥 ok';
  const text = notificationText({ ...lead, name: emoji, message: emoji }, { triage });
  assert.ok(text.includes(`Name: ${emoji}\n`));
  assert.ok(text.includes(`│ ${emoji}\n`));
});

test('a very long run of fillers is handled quickly', () => {
  const started = performance.now();
  for (const filler of ['\u3164', '\u200d', '\u3164\u200d', ' \u200d\u200d']) {
    notificationText({ ...lead, name: `a${filler.repeat(20000)}b`, message: `a${filler.repeat(20000)}b` }, { triage });
  }
  assert.ok(performance.now() - started < 1000);
});

test('the longest possible lead fits in one message and keeps its id', () => {
  for (const filler of ['я', '\n', '<', '😀', 'x\n']) {
    const long = filler.repeat(6000);
    const huge = { ...lead, name: long, email: long, phone: long, message: long, page_url: long, form_id: long, tracking: { utm_source: long } };
    const everything = { ...triage, spam_likelihood: 'high', summary: `s${long}`, missing_information: Array(10).fill(long), draft_reply: `d${long}` };
    for (const result of [{ triage: everything }, { triage: null, reason: long }]) {
      const text = notificationText(huge, result);
      assert.ok(text.length <= 4096, `${text.length}`);
      assert.ok(text.endsWith(lead.id), JSON.stringify(filler));
      assert.ok(text.isWellFormed());
    }
  }
});
