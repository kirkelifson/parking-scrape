const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const ParkingReplay = require('./replay.js');
const ParkingStadium = require('./stadium.js');

function element(dataset = {}, children = []) {
  const listeners = {};
  return {
    dataset, children, style: {}, options: [], selectedOptions: [], clientWidth: 100,
    addEventListener(type, listener) { listeners[type] = listener; },
    click() { listeners.click({currentTarget: this}); },
    blur() {}, setAttribute() {}, removeAttribute() {}, append() {}, replaceChildren() {},
    closest: () => ({}), querySelector: () => ({style: {}}),
    classList: {toggle() {}}, getContext: () => ({fillRect() {}}),
    insertRow: () => element(), insertCell: () => element(),
  };
}

const settle = () => new Promise(setImmediate);

async function startReplay({manifest, files, createScene = () => null,
  baseball = {isBaseball: () => false, gameAt: () => ({})}}) {
  const main = element({campus:'main'}), downtown = element({campus:'downtown'});
  const totalRow = () => ({firstElementChild: {}, lastElementChild: {}});
  const elements = new Map([['speed', {value: '4'}], ['game-totals', element({}, [totalRow(), totalRow()])]]);
  let tick, hash;
  const window = {UCFCampus:{main:{garages:{A:{}}}, downtown:{garages:{Amelia:{}}}}, createParkingScene: createScene};
  const document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    createElement: () => element(), querySelector: () => downtown,
    querySelectorAll: () => [main, downtown], addEventListener() {},
  };
  runInNewContext(readFileSync(`${__dirname}/app.js`, 'utf8'), {
    window, document, ParkingReplay, ParkingStadium, URLSearchParams, performance, console,
    ParkingTraffic: {MAIN_TRAFFIC_HISTORY_SLOTS: 0}, ParkingDecks: {occupancyStatus: () => null},
    ParkingGreekWalk: {winEvents: () => []}, ParkingBaseball: baseball,
    location: {hash: ''}, history: {replaceState(_state, _title, next) { hash = next; }},
    matchMedia: () => ({matches: true}), getComputedStyle: () => ({getPropertyValue: () => ''}),
    ResizeObserver: class { observe() {} }, Option: class {}, addEventListener() {},
    requestAnimationFrame(callback) { tick = callback; },
    fetch: async url => ({ok: true, json: () => url === 'data/index.json' ? manifest : files[url]}),
  });
  await settle();
  return {...window.__app, main, downtown, element: document.getElementById, hash: () => hash, tick: now => tick(now)};
}

module.exports = {startReplay, settle};
