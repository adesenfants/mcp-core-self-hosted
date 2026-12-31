// Calls every tool on the router, in every mode, with a problem whose answer is known.
// Fails if the router offers a tool that has no test here. Needs all plugins in pins.txt.
// usage: node tests/tools.mjs http://HOST:8787 SECRETS_FILE
import { readFileSync } from "node:fs";
import jsQR from "jsqr";
import { Resvg } from "@resvg/resvg-js";

const base = new URL(process.argv[2]).origin;
const token = readFileSync(process.argv[3], "utf8").match(/^MCP_ACCESS_TOKEN=(.+)$/m)[1].trim();

const near = (a, b, tol = 1e-3) => Math.abs(a - b) <= tol;
const is = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const people = "region,sales\nwest,100\nwest,120\neast,90";
const list = [2, 4, 4, 4, 5, 5, 7, 9];
const m2 = [[1, 2], [3, 4]];
const hmm = { states: ["H", "L"], observation_vocab: ["up", "dn"], transition: [[0.7, 0.3], [0.4, 0.6]], emission: [[0.8, 0.2], [0.3, 0.7]] };
const different = { variables: { x: [1, 2, 3], y: [1, 2, 3] }, constraints: [{ type: "all_different", vars: ["x", "y"] }] };
const relay = {
  rails: { vcc_v: 5, gpio_high: true },
  components: [
    { id: "q1", type: "nmos", model: "AO3400", g: "gpio", d: "coil", s: "gnd" },
    { id: "k1", type: "relay_spdt", rated_v: 5, coil_p: "vcc", coil_n: "coil", com: "vcc", nc: "nc", no: "no" },
  ],
};
const relayOn = (r) => r.components.find((c) => c.id === "k1").energized === true;
const spacer = { op: "subtract", children: [{ op: "cylinder", radius: 10, height: 10 }, { op: "cylinder", radius: 4, height: 14 }] };
async function qrText(r) {
  const svg = await (await fetch(r.svg_url)).text();
  const { pixels, width, height } = new Resvg(svg, { background: "#fff" }).render();
  return jsQR(new Uint8ClampedArray(pixels), width, height)?.data;
}

// [tool, what is checked, arguments, is the answer right?]
const cases = [
  ["core_catalog", "lists plugins", {}, (r) => r.plugins.length >= 13],
  ["core_directory", "maker is installed", {}, (r) => r.plugins.find((p) => p.plugin_id === "maker").installed],

  ["calc_eval", "12.5 x 4 + sqrt(144) = 62", { expression: "(12.5 * 4) + sqrt(144)" }, (r) => r.result === 62],
  ["calc_convert", "180 C = 356 F", { value: 180, from: "c", to: "f" }, (r) => r.result === 356],
  ["calc_scale", "2 cups x 1.5 = 3", { factor: 1.5, items: [{ name: "flour", amount: 2, unit: "cup" }] }, (r) => r.items[0].scaled === 3],
  ["calc_date", "diff: 1 Jan to 25 Dec = 358 days", { mode: "diff", start: "2026-01-01", end: "2026-12-25" }, (r) => r.days === 358],
  ["calc_date", "add: 30 Jan + 3 days = 2 Feb", { mode: "add", start: "2026-01-30", days: 3 }, (r) => r.result_utc.startsWith("2026-02-02")],
  ["calc_date", "cron: weekdays at 06:00", { mode: "cron", cron: "0 6 * * 1-5", count: 3 }, (r) => r.next_runs.length === 3 && r.next_runs.every((d) => new Date(d).getUTCHours() === 6 && new Date(d).getUTCDay() % 6 !== 0)],
  ["calc_id_hash", "hash: SHA-256 of abc", { action: "hash", text: "abc" }, (r) => r.hex.startsWith("ba7816bf8f01cfea")],
  ["calc_id_hash", "token: 32 hex characters", { action: "token", length: 32, charset: "hex" }, (r) => /^[0-9a-f]{32}$/.test(r.token)],
  ["calc_id_hash", "uuid: valid version 4", { action: "uuid" }, (r) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]/.test(r.uuids[0])],

  ["circuit_simulate", "GPIO high switches the relay on", relay, relayOn],

  ["data_graph", "shortest_path: a-b-d = 5", { mode: "shortest_path", start: "a", target: "d", edges: [{ from: "a", to: "b", weight: 2 }, { from: "b", to: "d", weight: 3 }, { from: "a", to: "d", weight: 9 }] }, (r) => r.distance === 5 && is(r.path, ["a", "b", "d"])],
  ["data_graph", "toposort: frame, wire, paint", { mode: "toposort", edges: [{ from: "wire", to: "paint" }, { from: "frame", to: "wire" }] }, (r) => is(r.order, ["frame", "wire", "paint"])],
  ["data_graph", "pagerank: equal pages score equally", { mode: "pagerank", edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }] }, (r) => r.ranking.every((n) => n.score === 0.5)],
  ["data_graph", "components: two groups", { mode: "components", directed: false, edges: [{ from: "a", to: "b" }, { from: "c", to: "d" }] }, (r) => r.component_count === 2],
  ["data_graph", "mst: cheapest links = 3", { mode: "mst", directed: false, edges: [{ from: "a", to: "b", weight: 1 }, { from: "b", to: "c", weight: 2 }, { from: "a", to: "c", weight: 5 }] }, (r) => r.total_weight === 3],
  ["data_timeseries", "summary: mean 5", { mode: "summary", values: list }, (r) => r.mean === 5 && near(r.stdev, 2.1381)],
  ["data_timeseries", "rolling: means 2, 3, 4", { mode: "rolling", values: [1, 2, 3, 4, 5], window: 3 }, (r) => is(r.series.map((s) => s.rolling_mean), [2, 3, 4])],
  ["data_timeseries", "anomalies: finds 95", { mode: "anomalies", values: [10, 11, 10, 95, 12, 11], threshold: 2.5 }, (r) => r.anomaly_count === 1 && r.anomalies[0].value === 95],
  ["data_timeseries", "forecast: 10..60 continues 70, 80", { mode: "forecast", values: [10, 20, 30, 40, 50, 60], horizon: 2 }, (r) => is(r.forecast.map((f) => f.value), [70, 80])],
  ["data_timeseries", "fft: repeats every 4 samples", { mode: "fft", values: [0, 1, 0, -1, 0, 1, 0, -1] }, (r) => r.top_periods[0].period_samples === 4],
  ["data_diff", "text: one line changed", { mode: "text", a: "one\ntwo", b: "one\nthree" }, (r) => r.stats.added === 1 && r.stats.removed === 1],
  ["data_diff", "json: y changed", { mode: "json", a: { x: 1, y: 2 }, b: { x: 1, y: 3 } }, (r) => r.change_count === 1 && r.changes[0].path === "/y"],
  ["data_diff", "merge3: both edits kept", { mode: "merge3", base: "a\nb\nc", ours: "A\nb\nc", theirs: "a\nb\nC" }, (r) => r.clean_merge && r.merged_text === "A\nb\nC"],
  ["data_diff", "merge3: conflict reported", { mode: "merge3", base: "a\nb", ours: "a\nb2", theirs: "a\nb3" }, (r) => r.conflict_count === 1],
  ["data_text", "6 words in 2 sentences", { text: "First sentence. Second sentence with keywords." }, (r) => r.counts.words === 6 && r.counts.sentences === 2],
  ["data_sql", "SUM(10, 20) = 30", { tables: { t: [{ id: 1, v: 10 }, { id: 1, v: 20 }] }, sql: "SELECT id, SUM(v) AS total FROM t GROUP BY id" }, (r) => r.rows[0].total === 30],

  ["decision_matrix", "cheaper and faster wins", { criteria: [{ name: "cost", weight: 0.4, direction: "min" }, { name: "speed", weight: 0.6, direction: "max" }], options: [{ name: "worse", scores: { cost: 20, speed: 8 } }, { name: "better", scores: { cost: 10, speed: 9 } }] }, (r) => r.winner === "better"],
  ["decision_ahp", "3 times as important = 75%", { criteria: ["cost", "reliability"], comparisons: [{ a: "reliability", b: "cost", ratio: 3 }] }, (r) => near(r.weights.reliability, 0.75)],
  ["decision_montecarlo", "chance of 40 or more = 61%", { expression: "rev - cost", variables: { rev: { dist: "normal", mean: 100, stdev: 15 }, cost: { dist: "uniform", min: 40, max: 70 } }, trials: 5000, target: 40 }, (r) => near(r.mean, 45, 1) && near(r.prob_ge_target, 0.6136, 0.03)],

  ["logic_sat", "solve: A and not B", { mode: "solve", formula: "A & !B" }, (r) => is(r.solutions, [{ A: true, B: false }])],
  ["logic_sat", "solve: A and not A is impossible", { mode: "solve", formula: "A & !A" }, (r) => r.satisfiable === false],
  ["logic_sat", "truth_table: A or B, 3 of 4", { mode: "truth_table", formula: "A | B" }, (r) => r.true_count === 3 && r.total_rows === 4],
  ["logic_sat", "equiv: De Morgan's law", { mode: "equiv", formula: "!(A & B)", formula_b: "!A | !B" }, (r) => r.equivalent === true],
  ["logic_cp", "6 ways to pick two different numbers", { ...different, max_solutions: 10 }, (r) => r.solutions_found === 6],
  ["logic_fsm", "idle to done in 2 steps", { states: ["idle", "run", "done"], initial: "idle", accepting: ["done"], transitions: [{ from: "idle", event: "go", to: "run" }, { from: "run", event: "ok", to: "done" }], shortest_to: "done" }, (r) => r.shortest_path.steps === 2 && r.deterministic],
  ["logic_regex", "warns about a slow pattern", { pattern: "(a+)+$", samples: ["aaaa!"] }, (r) => r.redos_audit.risk === "high" && !r.results[0].matched],
  ["logic_schema", "validate: text is not a number", { mode: "validate", schema: { type: "object", properties: { id: { type: "integer" } } }, instance: { id: "x" } }, (r) => r.valid === false && r.errors[0].path === "$.id"],
  ["logic_schema", "diff: new required field breaks", { mode: "diff", old_schema: { type: "object", required: ["id"] }, new_schema: { type: "object", required: ["id", "name"] } }, (r) => r.compatible === false],

  ["maker_cutlist", "1d: four 30in from 96in = 2 boards", { mode: "1d", stock_length: 96, kerf: 0.125, parts: [{ label: "a", length: 30, qty: 4 }] }, (r) => r.stocks_needed === 2 && r.layouts[0].used === 90.25],
  ["maker_cutlist", "2d: two half-size panels = 1 sheet", { mode: "2d", sheet_width: 48, sheet_height: 96, kerf: 0.125, parts: [{ label: "p", width: 24, height: 48, qty: 2 }] }, (r) => r.sheets_needed === 1 && r.piece_count === 2],
  ["maker_circuit", "ohms: 12 V across 6 ohm = 2 A", { mode: "ohms", voltage: 12, resistance: 6 }, (r) => r.current_a === 2 && r.power_w === 24],
  ["maker_circuit", "divider: 12 V with 1k and 2k = 8 V", { mode: "divider", vin: 12, r1: 1000, r2: 2000 }, (r) => r.vout_unloaded === 8],
  ["maker_circuit", "led: 5 V, 2 V, 20 mA = 150 ohm", { mode: "led", v_supply: 5, v_forward: 2, current_ma: 20 }, (r) => r.r_exact_ohm === 150],
  ["maker_circuit", "wire_drop: 25 ft of 12 AWG = 0.79 V", { mode: "wire_drop", voltage: 12, current: 10, length_ft: 25, awg: 12 }, (r) => near(r.evaluated_awg.voltage_drop_v, 0.794, 0.005)],
  ["maker_circuit", "battery_solar: 10 W all day = 240 Wh", { mode: "battery_solar", load_watts: 10, hours_per_day: 24, system_voltage: 12, battery_ah: 100, dod: 0.5, sun_hours: 4, panel_watts: 100 }, (r) => r.daily_wh === 240 && r.autonomy_days === 2.5],
  ["maker_circuit", "simulate: maker reaches circuit-sim", { mode: "simulate", ...relay }, relayOn],
  ["maker_geo", "distance: London to Paris = 344 km", { mode: "distance", lat1: 51.5074, lon1: -0.1278, lat2: 48.8566, lon2: 2.3522 }, (r) => near(r.distance_km, 343.56, 0.5)],
  ["maker_geo", "destination: 111 km east = 1 degree", { mode: "destination", lat: 0, lon: 0, bearing_deg: 90, distance_km: 111.195 }, (r) => near(r.lon, 1) && near(r.lat, 0)],
  ["maker_geo", "grade: 12 in 100 = 12%", { mode: "grade", rise: 12, run: 100 }, (r) => r.slope_pct === 12 && r.angle_deg === 6.84],
  ["maker_geo", "path: two 1-degree legs = 222 km", { mode: "path", points: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }] }, (r) => near(r.total_km, 222.39, 0.1)],
  ["maker_thermo", "heatsink: 35 W runs too hot", { mode: "heatsink", power_w: 35, t_ambient_c: 25, t_junction_max_c: 105, r_sa: 1.2 }, (r) => r.t_heatsink_c === 67 && r.safe === false],
  ["maker_thermo", "peltier: 60 W + 20 W = 80 W hot side", { mode: "peltier", v_supply: 12, i_amps: 5, q_cold_w: 20, r_heatsink_c_per_w: 0.5, t_ambient_c: 25 }, (r) => r.q_hot_total_w === 80 && r.est_hot_side_c === 65],
  ["maker_thermo", "btu: 1 kg of water up 10 C = 41.86 kJ", { mode: "btu", mass_kg: 1, specific_heat_j_kgk: 4186, delta_t_c: 10, time_sec: 60 }, (r) => r.energy_kj === 41.86],
  ["maker_thermo", "pipe_drop: 5 gpm in 3/4in = 3.63 ft/s", { mode: "pipe_drop", flow_gpm: 5, diameter_in: 0.75, length_ft: 50 }, (r) => near(r.velocity_ft_s, 3.631, 0.01) && r.regime === "turbulent"],

  ["markov_analyze", "long-run share = 0.8", { states: ["ok", "fail"], transition: [[0.9, 0.1], [0.4, 0.6]] }, (r) => near(r.stationary_distribution.ok, 0.8)],
  ["markov_simulate", "b about 60% of the time", { states: ["a", "b"], transition: [[0.7, 0.3], [0.2, 0.8]], trials: 200 }, (r) => near(r.empirical_visit_frequencies.b, 0.6, 0.06)],
  ["markov_fit", "s0 always goes to s1", { sequence: ["s0", "s1", "s1", "s0", "s1"], smoothing: 0 }, (r) => is(r.transition_matrix, [[0, 1], [0.5, 0.5]])],
  ["markov_hmm", "viterbi: H H H", { mode: "viterbi", ...hmm, observations: ["up", "dn", "up"] }, (r) => is(r.most_likely_states, ["H", "H", "H"])],
  ["markov_hmm", "forward: chance of up = 0.55", { mode: "forward", ...hmm, observations: ["up"] }, (r) => near(r.probability, 0.55)],
  ["markov_hmm", "posterior: up means H, 73%", { mode: "posterior", ...hmm, observations: ["up"] }, (r) => near(r.posteriors[0].H, 0.7273)],

  ["math_symbolic", "diff: x^3 gives 3x^2", { expression: "x^3", action: "diff", variable: "x" }, (r) => r.result === "3*x^2"],
  ["math_symbolic", "simplify: x*1 + 0 = x", { expression: "x*1 + 0", action: "simplify" }, (r) => r.result === "x"],
  ["math_symbolic", "eval: 3^2 + 1 = 10", { expression: "x^2 + y", action: "eval", values: { x: 3, y: 1 } }, (r) => r.evaluated === 10],
  ["math_linalg", "rref", { op: "rref", matrix: [[1, 2, 3], [4, 5, 6]] }, (r) => is(r.rref, [[1, 0, -1], [0, 1, 2]])],
  ["math_linalg", "det = -2", { op: "det", matrix: m2 }, (r) => near(r.determinant, -2)],
  ["math_linalg", "inv", { op: "inv", matrix: m2 }, (r) => is(r.inverse, [[-2, 1], [1.5, -0.5]])],
  ["math_linalg", "mul", { op: "mul", matrix: m2, matrix_b: [[5, 6], [7, 8]] }, (r) => is(r.product, [[19, 22], [43, 50]])],
  ["math_linalg", "transpose", { op: "transpose", matrix: m2 }, (r) => is(r.transpose, [[1, 3], [2, 4]])],
  ["math_linalg", "solve: 1.8, 1.4", { op: "solve", matrix: [[2, 1], [1, 3]], vector_b: [5, 6] }, (r) => is(r.solution, [1.8, 1.4])],
  ["math_linalg", "eigen: 3 and 1", { op: "eigen", matrix: [[2, 1], [1, 2]] }, (r) => is(r.eigenvalues, [3, 1])],
  ["math_solve", "roots: x^2 = 4 at -2 and 2", { mode: "roots", expression: "x^2 - 4", a: -5, b: 5 }, (r) => is(r.roots, [-2, 2])],
  ["math_solve", "integrate: x^2 from 0 to 3 = 9", { mode: "integrate", expression: "x^2", a: 0, b: 3 }, (r) => near(r.value, 9)],
  ["math_solve", "ode: 100 decays to 36.79", { mode: "ode", expression: "-0.1 * y", a: 0, y0: 100, b: 10 }, (r) => near(r.y_end, 100 / Math.E)],
  ["math_stats", "summary: median 4.5", { mode: "summary", data: list }, (r) => r.mean === 5 && r.median === 4.5 && r.pop_stdev === 2],
  ["math_stats", "regress: slope 1.99", { mode: "regress", x: [1, 2, 3, 4], y: [2.1, 4.0, 5.9, 8.1] }, (r) => near(r.slope, 1.99) && near(r.intercept, 0.05)],
  ["math_stats", "normal: 1.96 is the 97.5% point", { mode: "normal", value: 1.96, mean: 0, stdev: 1 }, (r) => near(r.cdf, 0.975)],

  ["model3d_presets", "has the spacer", {}, (r) => Boolean(r.spacer?.spec)],
  ["model3d_measure", "40x20x4 box = 3200 mm3", { spec: { op: "box", size: [40, 20, 4] } }, (r) => r.volume_mm3 === 3200],
  ["model3d_build", "spacer volume and STL file", { label: "Spacer", spec: spacer }, async (r) => near(r.metrics.volume_mm3, 2608.9, 1) && (await (await fetch(r.stl_url)).arrayBuffer()).byteLength === 84 + 50 * r.metrics.triangles],

  ["prolog_query", "Socrates is mortal", { program: "mortal(X) :- human(X). human(socrates).", query: "mortal(X)" }, (r) => r.solutions[0].X === "socrates"],
  ["prolog_validate", "2 clauses", { program: "parent(a, b). old(X) :- parent(X, _)." }, (r) => r.valid && r.clause_count === 2],
  ["prolog_trace", "shows its steps", { program: "edge(a,b). edge(b,c).", query: "edge(a,X)", trace_limit: 20 }, (r) => r.solutions[0].X === "b" && r.trace.length === 2],

  ["qr_generate", "decodes back", { data: "hello \u00e9 \u2713" }, async (r) => (await qrText(r)) === "hello \u00e9 \u2713"],
  ["qr_wifi", "decodes to a valid Wi-Fi code", { ssid: "Home;Net", password: "p@ss:1" }, async (r) => (await qrText(r)) === "WIFI:T:WPA;S:Home\\;Net;P:p@ss\\:1;H:false;;"],
  ["qr_vcard", "decodes to a contact card", { name: "Ada Test", phone: "+15550100" }, async (r) => (await qrText(r)) === "BEGIN:VCARD\nVERSION:3.0\nFN:Ada Test\nTEL;TYPE=CELL:+15550100\nEND:VCARD"],

  ["quant_lp", "textbook problem: best = 36", { sense: "max", objective: [3, 5], constraints: [{ coeffs: [1, 0], op: "<=", rhs: 4 }, { coeffs: [0, 2], op: "<=", rhs: 12 }, { coeffs: [3, 2], op: "<=", rhs: 18 }] }, (r) => near(r.objective_value, 36) && near(r.solution.x1, 2) && near(r.solution.x2, 6)],
  ["quant_game", "prisoner's dilemma: both defect", { payoffs_a: [[3, 0], [5, 1]], payoffs_b: [[3, 5], [0, 1]], row_strategies: ["C", "D"], col_strategies: ["C", "D"] }, (r) => r.pure_nash_equilibria.length === 1 && r.pure_nash_equilibria[0].row === "D"],
  ["quant_bayes", "test: rare condition = 8.76%", { mode: "test", prevalence: 0.01, sensitivity: 0.95, specificity: 0.9 }, (r) => near(r.ppv_prob_true_given_pos, 0.0875576, 1e-5)],
  ["quant_bayes", "update: even odds become 80%", { mode: "update", hypotheses: [{ name: "A", prior: 0.5 }, { name: "B", prior: 0.5 }], evidence: [{ name: "e", likelihoods: { A: 0.8, B: 0.2 } }] }, (r) => JSON.stringify(r).includes('"posterior":{"A":0.8,"B":0.2}')],
  ["quant_finance", "amortize: $25,000 at 6% = $483.32", { mode: "amortize", principal: 25000, annual_rate: 0.06, years: 5 }, (r) => near(r.periodic_payment, 483.32, 0.005)],
  ["quant_finance", "npv_irr: 100 to 110 = 10%", { mode: "npv_irr", rate: 0.1, cashflows: [-100, 110] }, (r) => near(r.npv, 0) && near(r.irr, 0.1)],
  ["quant_finance", "runway: 1000 at 100 a month = 10", { mode: "runway", starting_balance: 1000, monthly_inflow: 0, monthly_outflow: 100 }, (r) => r.runway_months === 10],
  ["quant_queue", "2 servers: 71% wait", { arrival_rate: 8, service_rate: 5, servers: 2, target_wait: 0.2 }, (r) => near(r.prob_wait_erlang_c, 0.7111) && r.target_wait_sizing.min_servers === 3],
  ["quant_ab", "proportion: 11% against 14%, p = 0.043", { mode: "proportion", control_n: 1000, control_conv: 110, variant_n: 1000, variant_conv: 140 }, (r) => near(r.frequentist.p_value, 0.0425)],
  ["quant_ab", "means: t = 3.54", { mode: "means", control: { mean: 10, stdev: 2, n: 100 }, variant: { mean: 11, stdev: 2, n: 100 } }, (r) => near(r.t_statistic, 3.5355)],
  ["quant_ab", "sample_size: about 3840 each", { mode: "sample_size", baseline_rate: 0.1, mde_absolute: 0.02, alpha: 0.05, power: 0.8 }, (r) => near(r.sample_size_per_arm, 3840, 5)],

  ["table_profile", "3 rows, median 100", { data: people }, (r) => r.row_count === 3 && r.columns.sales.median === 100],
  ["table_query", "median of 120 and 140 = 130", { data: [{ d: "eng", pay: 120 }, { d: "eng", pay: 140 }], group_by: ["d"], agg: [{ col: "pay", fn: "median", as: "mid" }] }, (r) => r.rows[0].mid === 130],
  ["table_pivot", "x = 1, y = 2", { data: "row,col,val\na,x,1\na,y,2", index: "row", columns: "col", values: "val" }, (r) => is(r.rows, [{ row: "a", x: 1, y: 2 }])],
  ["table_correlate", "y = 2x correlates fully", { data: [{ x: 1, y: 2 }, { x: 2, y: 4 }, { x: 3, y: 6 }] }, (r) => near(r.matrix.x.y, 1)],
];

async function rpc(method, params = {}) {
  const r = await fetch(`${base}/mcp`, {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

const offered = (await rpc("tools/list")).tools.map((t) => t.name);
let failed = 0;
const passed = new Map();
for (const [name, what, args, right] of cases) {
  try {
    const result = await rpc("tools/call", { name, arguments: args });
    const text = result.content[0].text;
    if (result.isError) throw new Error(text);
    if (!(await right(JSON.parse(text)))) throw new Error(`wrong answer: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
    passed.set(name, [...(passed.get(name) || []), what]);
  } catch (e) { failed++; console.log(`FAIL  ${name} ${what}: ${e.message}`); }
}
for (const [name, whats] of passed) console.log(`ok    ${name}: ${whats.join("; ")}`);
const untested = offered.filter((n) => !cases.some(([c]) => c === n));
if (untested.length) { failed++; console.log(`FAIL  no test for: ${untested.join(" ")}`); }

console.log(`\n${offered.length} tools offered, ${passed.size} answered correctly, ${cases.length} problems, ${failed} failure(s)`);
process.exit(failed ? 1 : 0);
