/** @jest-environment node */
jest.mock('../api/firebase-admin', () => ({initAdmin: jest.fn()}));
jest.mock('../api/_auth', () => ({applyCors: jest.fn(), requireManager: jest.fn(), requireAdmin: jest.fn()}));
const provider = require.resolve('resend', {paths: [require.resolve('../api/_crm')]});
jest.mock(require.resolve('resend', {paths: [require.resolve('../api/_crm')]}), () => ({Resend: jest.fn()}));
const {Resend} = require(provider);
const {initAdmin} = require('../api/firebase-admin');
const {requireManager, requireAdmin} = require('../api/_auth');
const crm = require('../api/_crm');
const approval = require('../api/send-rsvp-confirmation');
const email = 'owner@example.test';
let store, send, batch, db;

beforeEach(() => {
  process.env.RESEND_API_KEY = 'mock';
  store = new Map();
  const collection = name => {
    const doc = id => {
      const path = name + '/' + id;
      const ref = {id, path, firestore: db, update: data => store.set(path, {...store.get(path), ...data}),
        get: () => ({exists: store.has(path), ref, id, data: () => store.get(path), get: field => store.get(path)?.[field]})};
      return ref;
    };
    return {doc, where: (key, op, value) => ({limit: () => ({get: () => {
      const docs = [...store].filter(([path, data]) => path.startsWith(name + '/') && data[key] === value)
        .map(([path]) => doc(path.split('/')[1]).get());
      return {docs, empty: !docs.length};
    }})})};
  };
  const tx = {get: ref => ref.get(), getAll: (...refs) => refs.map(ref => ref.get()),
    set: (ref, data) => ref.update(data), create: (ref, data) => ref.update(data),
    delete: ref => store.delete(ref.path), update: (ref, data) => ref.update(data), commit: jest.fn()};
  db = {collection, batch: () => tx, runTransaction: fn => fn(tx)};
  const admin = {firestore: () => db};
  initAdmin.mockReturnValue(admin);
  requireManager.mockResolvedValue({admin});
  requireAdmin.mockResolvedValue({admin, decoded: {uid: 'test'}});
  send = jest.fn().mockResolvedValue({data: {id: 'test'}});
  batch = jest.fn().mockResolvedValue({data: {data: [{id: 'test'}]}});
  Resend.mockImplementation(() => ({emails: {send}, batch: {send: batch}}));
});

async function post(handler, body, query = {}, method = 'POST') {
  const res = {code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json() {}, send() {}};
  await handler({headers: {}, method, query, body}, res);
  return res.code;
}

test('newsletter needs confirmation, GET does not enroll, unsubscribe blocks campaigns', async () => {
  const query = {newsletter: '1'};
  expect(await post(crm, {email}, query)).toBe(400);
  expect(send).not.toHaveBeenCalled();
  expect(await post(crm, {email, consent: true}, query)).toBe(202);
  const confirm = {confirmNewsletter: send.mock.calls[0][0].text.match(/confirmNewsletter=([a-f0-9]{64})/)[1]};
  expect(await post(crm, {}, confirm, 'GET')).toBe(200);
  const contacts = () => [...store.keys()].filter(key => key.startsWith('crmContacts/'));
  expect(contacts()).toHaveLength(0);
  expect(await post(crm, {}, confirm)).toBe(200);
  expect(await post(crm, {}, confirm)).toBe(410);
  const key = contacts()[0];
  const person = store.get(key);
  expect(person.status).toBe('subscribed');
  const campaign = {action: 'send', subject: 'Test', message: 'Hello', ids: [key.split('/')[1]], requestId: 'a'.repeat(36)};
  expect(await post(crm, campaign)).toBe(200);
  const mail = batch.mock.calls[0][0][0];
  expect(mail.text).toContain('PO Box 4531');
  expect(mail.html).toContain('PO Box 4531');
  expect(mail.headers['List-Unsubscribe']).toContain(person.unsubscribeToken);
  expect(await post(crm, {}, {unsubscribe: person.unsubscribeToken})).toBe(200);
  expect(store.get(key).status).toBe('unsubscribed');
  for (const status of ['unverified', 'subscribed']) {
    expect(await post(crm, {action: 'consent', id: campaign.ids[0], status, reason: 'import'})).toBe(409);
  }
  expect(await post(crm, {...campaign, requestId: 'b'.repeat(36)})).toBe(409);
  expect(batch).toHaveBeenCalledTimes(1);
});

test('approval only sends separate messages to registered guests without meal notes', async () => {
  store.set('rsvps/party', {eventId: 'demo', status: 'approved', email, firstName: 'Alex',
    attendees: [{email: 'plus@example.test', firstName: 'Robin'}], dietaryRestrictions: 'private meal detail'});
  const body = {rsvpId: 'party', eventData: {id: 'demo', title: 'Dinner'}, status: 'approved'};
  expect(await post(approval, body)).toBe(200);
  const messages = batch.mock.calls[0][0];
  expect(messages.map(m => m.to)).toEqual([email, 'plus@example.test']);
  expect(JSON.stringify(messages)).not.toContain('private meal detail');
  expect(JSON.stringify(messages[1])).not.toContain(email);
  expect(JSON.stringify(messages[1])).not.toContain('Alex');
});
