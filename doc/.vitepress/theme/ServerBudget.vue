<script setup lang="ts">
import { computed, ref } from 'vue'
import { bandwidth, exampleBytes, defaults, maxMembers, plan, seedIntervals } from './budget'

const settings = ref({ ...defaults })
const bytes = ref({ ...exampleBytes })
const byMembers = ref(false)
const target = ref(10000)
const result = computed(() => plan(settings.value, byMembers.value ? target.value : undefined))
const selected = computed(() => result.value.selected)
const network = computed(() => selected.value && bandwidth(selected.value.rate, bytes.value))
const volume = (gb: number) => gb >= 1000 ? count(gb / 1000) + ' TB' : count(gb) + ' GB'
const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const euros = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
const price = (cents: number) => euros.format(cents / 100)
const count = (value: number) => format.format(value)
</script>

<template>
  <section class="planner" aria-label="Monthly server budget">
    <div class="modes" role="group" aria-label="Estimate by">
      <button type="button" :aria-pressed="!byMembers" @click="byMembers = false">By budget</button>
      <button type="button" :aria-pressed="byMembers" @click="byMembers = true">By member count</button>
    </div>
    <div class="inputs">
      <label v-if="byMembers">Registered members
        <input v-model.number="target" type="number" min="1" :max="maxMembers" inputmode="numeric">
      </label>
      <label v-else>Monthly budget (€)
        <input v-model.number="settings.budget" type="number" min="0" max="1000000" step="0.01" inputmode="decimal">
      </label>
      <label>Monthly extras (€)
        <input v-model.number="settings.extras" type="number" min="0" max="1000000" step="0.01" inputmode="decimal">
      </label>
    </div>
    <div class="hint">Include backups and one twelfth of your annual domain cost in extras.</div>
    <div class="profiles" role="group" aria-label="Average active peers per registered member">
      <button v-for="n in [5, 20, 50]" :key="n" type="button" :aria-pressed="settings.peers === n" @click="settings.peers = n">
        {{ n }} peers<span> / member</span>
      </button>
    </div>
    <details>
      <summary>Adjust activity and reserve</summary>
      <div class="inputs">
        <label>Peers per member
          <input v-model.number="settings.peers" type="number" min="1" max="10000" inputmode="numeric">
        </label>
        <label>Browsing at peak (%)
          <input v-model.number="settings.browsing" type="number" min="1" max="100" inputmode="numeric">
        </label>
        <label>Seed interval
          <select v-model.number="settings.seedInterval">
            <option v-for="n in seedIntervals" :key="n" :value="n">{{ n / 60 }} min</option>
          </select>
        </label>
        <label>Reserve (%)
          <input v-model.number="settings.reserve" type="number" min="0" max="90" inputmode="numeric">
        </label>
      </div>
    </details>
    <details>
      <summary>Adjust bytes per HTTPS announce</summary>
      <div class="inputs">
        <label>Server receives (bytes)
          <input v-model.number="bytes.inbound" type="number" min="0" max="1000000000" step="any" inputmode="decimal">
        </label>
        <label>Server sends (bytes)
          <input v-model.number="bytes.outbound" type="number" min="0" max="1000000000" step="any" inputmode="decimal">
        </label>
      </div>
      <div class="hint">Use the in_B/req and out_B/req values from your announce test.</div>
    </details>

    <div class="receipt" aria-live="polite" aria-atomic="true">
      <div v-if="result.error" role="alert">{{ result.error }}</div>
      <template v-else-if="selected">
        <div class="headline">
          <div>
            <div class="hint">{{ byMembers ? 'Estimated monthly budget' : selected.tier.projected ? 'Projected members · CPU only' : 'Estimated registered members' }}</div>
            <strong>{{ byMembers ? price(selected.cost) : (selected.tier.projected ? '≈ ' : '') + count(selected.members) }}</strong>
          </div>
          <div class="bill">
            <b>{{ byMembers ? count(selected.members) + ' members' : price(selected.cost) + ' / month' }}</b>
            <div class="hint">{{ price(selected.cost * 12) }} / year</div>
          </div>
        </div>
        <div class="machine">
          <template v-if="selected.tier.units > 1">{{ selected.tier.units }} × 16 vCPU price units · {{ selected.tier.cores }} vCPUs equivalent</template>
          <template v-else>{{ selected.tier.cores }} vCPUs · {{ selected.tier.ram }} GB RAM</template>
          · {{ price(selected.tier.price) }} hosting
          <span v-if="settings.extras"> + {{ price(selected.cost - selected.tier.price) }} extras</span>
        </div>
        <div v-if="selected.tier.projected" class="forecast">
          <div>{{ count(selected.tabs) }} browsing at peak · {{ count(selected.active) }} active peers</div>
          <div>{{ count(selected.rate) }} announces/s · {{ settings.reserve }}% reserve</div>
          <div v-if="selected.members === maxMembers" class="notice">The model stops at {{ count(maxMembers) }} members.</div>
          <div class="notice">Beyond the mixed tests. This estimates CPU spend only. Validate memory, storage, network and database throughput separately.</div>
        </div>
        <div v-else class="meters">
          <div v-for="row in selected.meters" :key="row.label" class="metric">
            <span>{{ row.label }}</span>
            <div class="track" aria-hidden="true">
              <div :style="{ width: (100 * row.value / row.max) + '%' }"></div>
              <i :style="{ width: settings.reserve + '%' }"></i>
            </div>
            <span><b>{{ count(row.value) }}</b> / {{ count(row.max) }}</span>
          </div>
        </div>
        <div v-if="!selected.tier.projected" class="legend">
          <b>{{ selected.limiting ? selected.limiting + ' set the limit' : 'Within the test profile' }}</b>
          <span>{{ settings.reserve }}% held in reserve</span>
        </div>
        <div class="hint">
          {{ settings.peers }} peers per account, {{ settings.browsing }}% browsing, {{ settings.seedInterval / 60 }} min between seed announces.
          <span v-if="!selected.tier.projected">Bars compare projected traffic with a short mixed test.</span>
        </div>
        <div class="network">
          <b>Tracker renewals · 30 days</b>
          <template v-if="network">
            <div class="direction"><span>Outbound</span><strong>{{ volume(network.outbound.gb) }}</strong><span>{{ count(network.outbound.mbps) }} Mbit/s</span></div>
            <div class="direction"><span>Inbound</span><strong>{{ volume(network.inbound.gb) }}</strong><span>{{ count(network.inbound.mbps) }} Mbit/s</span></div>
            <div class="hint">Average at constant activity. Defaults use Caddy and 50 compact IPv4 peers per reply. Website traffic and transfer fees excluded.</div>
          </template>
          <div v-else role="alert">Enter 0 to 1,000,000,000 bytes for each direction.</div>
        </div>
        <div v-if="settings.seedInterval === 3600" class="notice">
          Downloads still renew every 10 minutes. Seed time credit is capped at 60 minutes per announce, so a late renewal can lose credit.
        </div>
        <div v-if="!selected.tier.projected && selected.members > 10000" class="notice">This projects beyond the 10,000 accounts in the test database.</div>
      </template>
      <div v-else-if="result.minimum">
        The first matching option costs {{ price(result.minimum) }} per month including extras.
        Increase your budget by {{ price(result.minimum - Math.round(settings.budget * 100)) }} to model it.
      </div>
    </div>
    <div class="foot">
      <span>Planning estimate only. The advertised plans were not tested.</span>
      <button type="button" @click="settings = { ...defaults }; bytes = { ...exampleBytes }; target = 10000; byMembers = false">Reset</button>
    </div>
  </section>
</template>

<style scoped>
.planner {
  --ink: #06665e;
  --wash: #edf8f5;
  --rule: #b6d8d0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  padding: 20px;
  font-size: 14px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}
.dark .planner { --ink: #85decf; --wash: #102723; --rule: #365853; }
.modes { display: flex; gap: 18px; border-bottom: 1px solid var(--vp-c-divider); margin-bottom: 14px; }
.modes button { padding: 4px 0 10px; color: var(--vp-c-text-2); border-bottom: 2px solid transparent; }
.modes button[aria-pressed="true"] { color: var(--ink); border-color: var(--ink); }
.inputs, .profiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
label, summary, button { font-weight: 600; }
input, select, .profiles button {
  display: block;
  width: 100%;
  margin-top: 5px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  padding: 8px 10px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 16px;
  min-height: 42px;
}
select { appearance: auto; }
.hint, .foot { color: var(--vp-c-text-2); font-size: 13px; }
.inputs + .hint { margin-top: 7px; }
.profiles { grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 12px 0; }
.profiles button { font-size: 13px; padding: 6px; }
.profiles button[aria-pressed="true"] { background: var(--ink); color: var(--vp-c-bg); border-color: var(--ink); }
.profiles button:hover { border-color: var(--ink); }
summary, button { cursor: pointer; }
summary { color: var(--ink); display: list-item; padding: 5px 0; }
details[open] summary { margin-bottom: 6px; }
.planner :focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }
.receipt { background: var(--wash); border-block: 1px solid var(--rule); margin: 16px -20px 0; padding: 18px 20px; }
.headline, .legend, .foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.headline strong { display: block; color: var(--ink); font-size: clamp(26px, 7vw, 40px); line-height: 1.2; letter-spacing: -.035em; overflow-wrap: anywhere; }
.bill { text-align: right; font-size: 17px; }
.machine { margin-top: 6px; }
.forecast { margin: 14px 0; }
.meters { display: grid; gap: 10px; margin: 18px 0 12px; }
.metric { display: grid; grid-template-columns: 145px 1fr 132px; align-items: center; gap: 10px; font-size: 13px; }
.metric span:last-child { text-align: right; }
.track { position: relative; background: var(--rule); height: 10px; border-radius: 3px; overflow: hidden; }
.track div { background: var(--ink); height: 100%; }
.track i, .legend span::before { background: repeating-linear-gradient(120deg, var(--wash) 0 3px, var(--rule) 3px 5px); }
.track i { position: absolute; right: 0; top: 0; height: 100%; }
.legend { color: var(--ink); font-size: 13px; margin-bottom: 8px; }
.legend span::before { content: ''; display: inline-block; width: 17px; height: 10px; margin-right: 5px; border: 1px solid var(--rule); }
.network { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--rule); }
.network b, .direction strong { color: var(--ink); }
.direction { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin: 6px 0; overflow-wrap: anywhere; }
.direction span:last-child { text-align: right; }
.notice { padding-top: 10px; font-weight: 500; }
.foot { padding-top: 12px; flex-wrap: nowrap; }
.foot button { color: var(--ink); padding: 5px; text-decoration: underline; }
@media (max-width: 700px), (min-width: 1280px) and (max-width: 1340px) {
  .metric { grid-template-columns: 1fr auto; gap: 4px; }
  .track { grid-area: 2 / 1 / 3 / 3; }
}
@media (max-width: 540px) {
  .planner { padding: 14px; }
  .receipt { margin-inline: -14px; padding: 14px; }
  .profiles span { display: none; }
  .inputs { font-size: 13px; gap: 8px; }
  .inputs label { display: flex; flex-direction: column; justify-content: space-between; }
  .bill { text-align: left; }
}
</style>
