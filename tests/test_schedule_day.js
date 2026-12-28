const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'data', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function section(start, end) {
  const first = script.indexOf(start);
  const last = script.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Trecho nao encontrado: ${start}`);
  return script.slice(first, last);
}

function setup() {
  const elements = {};
  const handlers = {};
  const requests = [];
  const alerts = [];
  let updates = 0;
  for (const [prefix, count] of [['w', 7], ['m', 31]]) {
    for (let day = 0; day < count; day++) {
      for (let slot = 0; slot < 3; slot++) {
        elements[`${prefix}-enabled-${day}-${slot}`] = { checked: slot !== 1 };
        elements[`${prefix}-arm-${day}-${slot}`] = { value: `08:0${slot}` };
        elements[`${prefix}-disarm-${day}-${slot}`] = { value: `18:0${slot}` };
      }
    }
  }

  const context = {
    document: {
      getElementById(id) {
        if (id === 'weekly-body' || id === 'monthly-body') {
          return { addEventListener(type, handler) { handlers[id] = handler; } };
        }
        return elements[id];
      }
    },
    safeTime: value => value,
    ensureCredentials: () => true,
    authHeader: 'test',
    fetch: async (url, options) => {
      requests.push({ url, payload: JSON.parse(options.body) });
      return { status: 200, ok: true };
    },
    alert: message => alerts.push(message),
    updateStatus: async () => { updates++; },
    loadConfig: () => { throw new Error('Edicoes pendentes nao devem ser apagadas'); },
    WEEK_DAYS: ['Domingo', 'Segunda', 'Terca', 'Quarta', 'Quinta', 'Sexta', 'Sabado'],
    MAX_WINDOWS_PER_DAY: 3
  };
  vm.createContext(context);
  vm.runInContext(
    section('    function scheduleWindowInputs(', '    function scheduleRow(') +
    section('    async function saveScheduleDay(', '    function getQuickTimes(') +
    section("    for (const bodyId of ['weekly-body', 'monthly-body']) {",
            "    document.getElementById('apply-week-all-btn')"),
    context
  );
  return { context, handlers, requests, alerts, getUpdates: () => updates };
}

test('botoes salvam individualmente os 7 dias semanais e 31 mensais', async () => {
  const { context, handlers, requests, getUpdates } = setup();
  const item = { enabled: true, arm_time: '22:00', disarm_time: '06:00' };
  for (const [prefix, count, body] of [['w', 7, 'weekly-body'], ['m', 31, 'monthly-body']]) {
    for (let day = 0; day < count; day++) {
      const html = context.scheduleWindowInputs(prefix, day, 0, item);
      assert.match(html, new RegExp(`data-schedule-prefix="${prefix}" data-schedule-day="${day}"`));
      assert.doesNotMatch(context.scheduleWindowInputs(prefix, day, 1, item), /data-schedule-day/);
      handlers[body]({ target: { closest: () => ({ dataset: {
        schedulePrefix: prefix, scheduleDay: String(day)
      } }) } });
      await new Promise(resolve => setImmediate(resolve));
      const request = requests[requests.length - 1];
      assert.equal(request.url, '/api/schedule');
      const isMonthly = prefix === 'm';
      assert.equal(request.payload[isMonthly ? 'save_month_day_index' : 'save_day_index'], day);
      const days = request.payload[isMonthly ? 'monthly' : 'weekly'];
      assert.equal(days.length, 1);
      assert.equal(days[0][isMonthly ? 'day' : 'day_index'], isMonthly ? day + 1 : day);
      assert.deepEqual(days[0].windows.map(window => window.arm_time), ['08:00', '08:01', '08:02']);
      assert.deepEqual(days[0].windows.map(window => window.enabled), [true, false, true]);
    }
  }
  assert.equal(requests.length, 38);
  assert.equal(getUpdates(), 38);
});

test('falhas de rede e de gravacao sao comunicadas sem atualizar o status', async () => {
  const { context, alerts, getUpdates } = setup();
  context.fetch = async () => { throw new Error('offline'); };
  await context.saveScheduleDay('m', 0);
  assert.match(alerts.pop(), /nao salvo/);
  context.fetch = async () => ({ status: 500, ok: false, text: async () => 'Falha ao salvar' });
  await context.saveScheduleDay('m', 30);
  assert.equal(alerts.pop(), 'Falha ao salvar');
  assert.equal(getUpdates(), 0);
});
