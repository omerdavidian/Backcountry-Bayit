/** @jest-environment node */
jest.mock('../api/_auth', () => ({requireAdmin: jest.fn()}));
jest.mock('../api/firebase-admin', () => ({initAdmin: jest.fn()}));
jest.mock(require.resolve('resend', {paths: [require.resolve('../api/_donations')]}), () => ({Resend: jest.fn()}));
const {Resend} = require(require.resolve('resend', {paths: [require.resolve('../api/_donations')]}));
const {requireAdmin} = require('../api/_auth');
const handler = require('../api/_donations');
const gift = {date:'2026-01-20', amount:'35.15', email:'donor@example.test', name:'Alex', method:'Zelle', reference:'demo'};
let records, send;

beforeEach(() => {
  records = new Map();
  const doc = id => ({id, update: data => records.set(id, {...records.get(id), ...data})});
  const snapshot = ref => ({id: ref.id, ref, exists: records.has(ref.id), get: key => records.get(ref.id)?.[key], data: () => records.get(ref.id)});
  const ledger = {doc};
  const tx = {get: ref => ref === ledger ? {docs: [...records.keys()].map(id => snapshot(doc(id)))} : snapshot(ref), getAll: (...refs) => refs.map(snapshot), create: (ref,data) => records.set(ref.id,data),
    update: (ref,data) => ref.update(data)};
  let tail = Promise.resolve();
  const db = {collection: () => ledger, runTransaction: callback => {
    const result = tail.then(() => callback(tx));
    tail = result.catch(() => {});
    return result;
  }};
  requireAdmin.mockResolvedValue({admin:{firestore: () => db}, decoded:{uid:'admin'}});
  process.env.RESEND_API_KEY = 'test';
  send = jest.fn().mockResolvedValue({data:{id:'mock'}});
  Resend.mockImplementation(() => ({emails:{send}}));
});

async function post(body) {
  const response = {code:200, setHeader(){}, status(code){this.code=code;return this;}, json(data){this.data=data;}};
  await handler({method:'POST',headers:{},body},response);
  return response;
}

test('admin only, transaction deduplication, review before approval and concurrent send protection', async () => {
  requireAdmin.mockRejectedValueOnce({status:403});
  const input = {action:'import',rows:[gift]};
  expect((await post(input)).code).toBe(403);
  expect((await post(input)).data.added).toBe(1);
  expect((await post(input)).data.skipped).toBe(1);
  const [id] = records.keys();
  expect(records.get(id).cents).toBe(3515);
  const approve = {id,action:'approve',version:1,approved:true};
  expect((await post(approve)).code).toBe(409);
  expect((await post({...gift,id,action:'save',version:1,status:'Received',method:'Check',draft:'Thank you Alex'})).code).toBe(200);
  expect(records.get(id).method).toBe('Check');
  expect((await post(input)).data.skipped).toBe(1);
  expect((await post(approve)).code).toBe(409);
  expect(send).not.toHaveBeenCalled();
  const results = await Promise.all([1,2].map(() => post({...approve,version:2})));
  expect(results.map(r => r.code).sort()).toEqual([200,409]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].text).toContain('Thank you Alex');
  expect(records.get(id).mail).toBe('Sent');
});

test('manual creation generates a draft and rejects invalid currency', async () => {
  expect((await post({...gift,action:'add',amount:'1.001'})).code).toBe(400);
  expect((await post({...gift,action:'add'})).data.added).toBe(1);
  expect([...records.values()][0].draft).toContain('$35.15');
  expect(send).not.toHaveBeenCalled();
});

test('provider feeds queue USD receipts, skip bank payouts, and tolerate retries', async () => {
  const original = global.fetch;
  const keys = ['PLAID_CLIENT_ID','PLAID_SECRET','PLAID_ACCESS_TOKEN','PLAID_ACCOUNT_ID','PAYPAL_CLIENT_ID','PAYPAL_CLIENT_SECRET'];
  for (const key of keys) process.env[key] = 'fixture';
  const transactions = ['Zelle from Alex', 'PAYPAL transfer', 'VENMO cashout'].map((name,i) => ({
    transaction_id: String(i), name, date: gift.date, iso_currency_code:'USD', amount:-35.15, account_id:'fixture',
  }));
  const reply = data => ({ok:true, json:async () => data});
  global.fetch = jest.fn().mockResolvedValueOnce(reply({transactions,total_transactions:3}))
    .mockResolvedValueOnce(reply({access_token:'test'}))
    .mockResolvedValueOnce(reply({transaction_details:[{transaction_info:{
      transaction_id:'fundraiser',transaction_amount:{value:'15.00',currency_code:'USD'},
      transaction_status:'S',transaction_initiation_date:'2026-01-20T15:00:00Z',
    }}]})).mockResolvedValueOnce(reply({transactions,total_transactions:3}));
  try {
    for (const source of ['Wells Fargo','PayPal','Wells Fargo']) {
      expect((await post({action:'sync',source})).code).toBe(200);
    }
    expect([...records.values()].map(g => [g.method,g.status])).toEqual([['Zelle','Review'],['PayPal','Review']]);
    expect(send).not.toHaveBeenCalled();
  } finally {
    global.fetch = original;
    for (const key of keys) delete process.env[key];
  }
});

test('donor profile updates reviewed gifts and leaves unrelated gifts and email delivery alone', async () => {
  await post({action:'import',rows:[{...gift,email:''},{...gift,email:'',reference:'second'}, {...gift,name:'Another',reference:'third'}]});
  const [first,second,third] = records.keys();
  const change = {action:'saveDonor',id:first,version:1,email:'new@example.test',address:'PO Box 100',ids:[first]};
  expect((await post(change)).code).toBe(409);
  expect((await post({...change,ids:[first,second]})).data.updated).toBe(2);
  expect(records.get(first).donorId).toBe(records.get(second).donorId);
  expect(records.get(second)).toMatchObject({email:'new@example.test',address:'PO Box 100'});
  expect(records.get(third).email).toBe(gift.email);
  expect(send).not.toHaveBeenCalled();
});

test('annual donor letters list received donations by date, total once and retain the per-gift acknowledgment threshold', () => {
  const {annualDonorGroups} = require('./utils/donationLetter');
  const donation = {name:'Sample Donor',date:'2026-03-01',status:'Received',cents:15000};
  const [summary] = annualDonorGroups([
    {...donation,id:'a'},
    {...donation,id:'b',date:'2026-02-01'},
    {...donation,id:'prior',date:'2025-01-01'},
    {...donation,id:'refunded',status:'Refunded'},
  ], '2026');
  expect(summary.donations.map(item => item.id)).toEqual(['b','a']);
  expect(summary.cents).toBe(30000);
  expect(summary.canAcknowledge).toBe(false);
  expect(summary.body).toContain('Robyn Goldstein (she/her)');
  const [formal] = annualDonorGroups([
    {...donation,id:'a',cents:25000,goodsStatement:'No goods or services were provided.'},
    {...donation,id:'b',cents:1000},
  ],'2026');
  expect(formal.canAcknowledge).toBe(true);
  expect(formal.body).toContain('No goods or services were provided.');
});

test('annual export automatically combines only donations strictly over $250 for the selected year', () => {
  const {annualDonorGroups} = require('./utils/donationLetter');
  const gift = {donorId:'linked', name:'Test Donor',date:'2026-09-01',status:'Received',cents:25001};
  const [summary] = annualDonorGroups([
    {...gift,id:'one'},
    {...gift,id:'two',date:'2026-01-01',cents:50000},
    {...gift,id:'exact',cents:25000},
    {...gift,id:'under',cents:24999},
    {...gift,id:'prior',date:'2025-09-01'},
    {...gift,id:'pending',status:'Review'},
  ], '2026', {overCents:25000});
  expect(summary.donations.map(item => item.id)).toEqual(['two','one']);
  expect(summary.cents).toBe(75001);
});
