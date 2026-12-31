'use strict';
// Run after "npm run build": it reads the built files.
const assert = require('node:assert/strict');
const { addressOf, extractEmails } = require('../dist/nodes/Smtping/emails.js');
const { Smtping } = require('../dist/nodes/Smtping/Smtping.node.js');

const CASES = [
  ["o'brien@example.com", ["o'brien@example.com"]],
  ["'jo@example.com', 'al@example.com'", ['jo@example.com', 'al@example.com']],
  ['"O\'Neil, Jo" <jo.o\'neil+x@example.com>', ["jo.o'neil+x@example.com"]],
  ['a@example.com|b@example.com;c@example.com\td@example.com', ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']],
  ['mailto:jo@example.com?subject=x (al@example.com).', ['jo@example.com', 'al@example.com']],
  ['\uFEFFemail\nJO_x-y@Example.com\u200B\njo_x-y@example.com', ['jo_x-y@example.com']],
  ['r&d@example.com josé@müller.example иван@почта.рф', ['r&d@example.com', 'josé@müller.example', 'иван@почта.рф']],
  [`${'x'.repeat(300000)}@ a@example.com`, ['a@example.com']],
];
for (const [text, want] of CASES) assert.deepEqual(extractEmails(text), want);

assert.equal(addressOf(' Jo Martin <jo@example.com> '), 'jo@example.com');
assert.equal(addressOf('mailto:jo@example.com'), 'jo@example.com');
assert.equal(addressOf("O'Brien@example.com"), "O'Brien@example.com");
assert.equal(addressOf('jo martin@example.com'), 'jo martin@example.com'); // never turned into another address
assert.equal(addressOf('example.com'), 'example.com');

// What the node sends for a pasted list and for items, with a fake API.
const sent = async (params, items = [{ json: {} }]) => {
  let body;
  await new Smtping().execute.call({
    getInputData: () => items,
    getCredentials: async () => ({}),
    getNode: () => ({ name: 'SMTPing', type: 'smtping', typeVersion: 1, position: [0, 0], parameters: {} }),
    getNodeParameter: (name, _i, fallback) => ({ resource: 'bulk', operation: 'submit', wait: false, emailField: 'email', ...params })[name] ?? fallback,
    helpers: { httpRequestWithAuthentication: async (_c, o) => { body = o.body; return { jobId: 'j1', status: 'Preparing' }; } },
  });
  return body.emails;
};
(async () => {
  assert.deepEqual(await sent({ source: 'list', emails: "Jo <jo@example.com>|o'brien@example.com" }), ['jo@example.com', "o'brien@example.com"]);
  assert.deepEqual(await sent({ source: 'items' }, [{ json: { email: 'Jo <jo@example.com>' } }, { json: { email: ' Al@example.com ' } }]), ['jo@example.com', 'al@example.com']);
  console.log('ok');
})();
