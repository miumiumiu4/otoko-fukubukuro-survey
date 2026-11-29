// 控えメールの送りすぎ防止のテスト。実行: node tests/mail-limit.test.js
// CacheService と MailApp は gas-mock.js の偽物に差し替えてあり、実際のメールは1通も送られない。
const assert = require('assert');
const { createGas } = require('./gas-mock');
const gas = createGas();
const { post, props, sheets, mails, clock, cacheData, cacheCtl, mailCtl } = gas;
gas.ctx.setup();
const adminKey = props.ADMIN_KEY;

const sid = post({ action: 'saveSurvey', adminKey, survey: { title: '送りすぎ防止テスト', questions: [
  { text: '名前', type: 'name' }, { text: 'メール', type: 'email', required: true }, { text: '感想', type: 'text' }
] } }).data.survey_id;
post({ action: 'setStatus', adminKey, survey_id: sid, status: 'published' });
const qs = post({ action: 'getSurvey', survey_id: sid }).data.questions;
const id = t => qs.find(x => x.text === t).question_id;
const ans = email => ({ [id('名前')]: 'テスト', [id('メール')]: email, [id('感想')]: 'よかった' });
const submit = (email, extra) => post(Object.assign({ action: 'submit', survey_id: sid, answers: ans(email) }, extra || {}));
const responses = () => sheets.Responses._data.length - 1;

// 1回目は送られ、2回目（同じ宛先・大文字小文字違い）は送られない。回答は2回とも保存される
let r = submit('test-a@example.com');
assert.ok(r.ok && r.data.mailed === true, JSON.stringify(r));
r = submit('TEST-A@example.com');
assert.ok(r.ok, '2回目も回答は受け付ける');
assert.strictEqual(r.data.mailed, false, '2回目は送られない');
assert.strictEqual(mails.length, 1);
assert.strictEqual(responses(), 2);

// キャッシュには宛先そのものを残さない
assert.ok(Object.keys(cacheData).every(k => !k.includes('@')), 'キャッシュのキーにアドレスを入れない');

// 別の宛先は送られる
assert.strictEqual(submit('test-b@example.com').data.mailed, true);
assert.strictEqual(mails.length, 2);

// 59分後はまだ送られない、1時間を過ぎたら送られる
clock.now += 59 * 60;
assert.strictEqual(submit('test-a@example.com').data.mailed, false);
clock.now += 61;
assert.strictEqual(submit('test-a@example.com').data.mailed, true);
assert.strictEqual(mails.length, 3);

// ハニーポット（人には見えない欄）が埋まっていたら送らない。回答の保存は続ける
const before = responses();
r = submit('test-c@example.com', { hp: 'http://spam.example' });
assert.ok(r.ok && r.data.mailed === false);
assert.strictEqual(mails.length, 3);
assert.strictEqual(responses(), before + 1);
// ハニーポットで止めた宛先は「送った」扱いにしないので、人の回答ならあとで送れる
assert.strictEqual(submit('test-c@example.com', { hp: '' }).data.mailed, true);
assert.strictEqual(mails.length, 4);

// 送信に失敗したら記録を戻し、次の回答では送れる
mailCtl.fail = true;
assert.strictEqual(submit('test-d@example.com').data.mailed, false);
mailCtl.fail = false;
assert.strictEqual(submit('test-d@example.com').data.mailed, true);
assert.strictEqual(mails.length, 5);

// CacheService が使えないときは、回答は保存してメールは送らない（送りすぎない側に倒す）
cacheCtl.broken = true;
const before2 = responses();
r = submit('test-e@example.com');
assert.ok(r.ok && r.data.mailed === false, JSON.stringify(r));
assert.strictEqual(responses(), before2 + 1);
assert.strictEqual(mails.length, 5);
cacheCtl.broken = false;

// 送り先はすべてテスト用のアドレスだけ
assert.ok(mails.every(m => /^test-[a-e]@example\.com$/.test(m.to)));

console.log('OK: mail limit tests passed');
