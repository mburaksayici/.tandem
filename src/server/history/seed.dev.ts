// Dev only: fill a throwaway TANDEM_DATA_DIR with ~8 months of realistic history for screenshots.
// TANDEM_DATA_DIR=/tmp/tandem-seed bun src/server/history/seed.dev.ts   (refuses ~/.tandem)
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { insertConversation, insertMessage, updateConversation } from "../agent/store";
import { openDb } from "../store/db";

const dir = process.env.TANDEM_DATA_DIR;
if (!dir || resolve(dir) === join(homedir(), ".tandem")) throw new Error("set TANDEM_DATA_DIR to a temp dir (never ~/.tandem)");
mkdirSync(dir, { recursive: true });
const db = openDb(join(dir, "tandem.db"));
if (db.query("SELECT 1 FROM panels").get()) throw new Error(`${dir} already has data`);

const DAY = 24 * 3600_000;
const now = Date.now();
const panels = { pay: "Payments platform", infra: "Infra & deploys" };
const folders: Record<string, [panel: keyof typeof panels, isGit: boolean]> = {
  "billing-api": ["pay", true], "checkout-web": ["pay", true], "ledger-worker": ["pay", true], "runbooks": ["pay", false],
  "terraform": ["infra", true], "k8s-manifests": ["infra", true], "ci-scripts": ["infra", false],
};

db.transaction(() => {
  Object.entries(panels).forEach(([id, name], i) => db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES (?, ?, ?, ?)", [id, name, i, now - 300 * DAY]));
  for (const [name, [panel, isGit]] of Object.entries(folders)) {
    const path = join(dir, "repos", name);
    mkdirSync(path, { recursive: true });
    db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES (?, ?, ?, ?, ?, NULL)", [name, panel, path, name, isGit ? 1 : 0]);
  }
})();

type Seed = { days: number; folders: string[]; title: string; summary: string; open?: boolean; turns: [prompt: string, tools: string[], reply: string][] };
const seeds: Seed[] = [
  { days: 241, folders: ["billing-api"], title: "Stripe webhook signature failures", summary: "Webhook handler read the parsed body instead of the raw bytes, so every signature check failed after the Express upgrade. Switched to express.raw on that route.",
    turns: [["Stripe webhooks started failing with 'No signatures found matching the expected signature'. Find out why.", ["Grep constructEvent", "Read src/webhooks/stripe.ts", "Edit src/server.ts"],
      "The global `express.json()` middleware now runs before the webhook route, so `constructEvent` receives a re-serialised body. I mounted `express.raw({ type: 'application/json' })` on `/webhooks/stripe` only and added a test that signs a fixture payload."]] },
  { days: 233, folders: ["terraform"], title: "Split terraform state per environment", summary: "Moved staging and prod out of one state file into separate S3 backends with their own lock tables. Imported existing resources without recreating them.",
    turns: [["Our single terraform state is getting scary. Split staging and prod.", ["Bash terraform state list", "Write envs/prod/backend.tf", "Write envs/staging/backend.tf"],
      "Created `envs/staging` and `envs/prod`, each with its own S3 backend and DynamoDB lock table. I used `terraform state mv` with `-state-out` so nothing is recreated; `plan` shows no changes in either env."]] },
  { days: 219, folders: ["ledger-worker", "billing-api"], title: "Kafka consumer lag on ledger-worker", summary: "Lag spiked because each message committed offsets synchronously. Batched commits every 500 messages and raised max.poll.records; lag back under 2s.",
    turns: [["ledger-worker consumer lag is 40 minutes during month-end. Why?", ["Read src/consumer.ts", "Edit src/consumer.ts", "Bash npm test"],
      "Every message called `commitSync`, which costs a round trip per record. Offsets are now committed every 500 messages or 5 seconds, and `max.poll.records` is 1000. A local replay of month-end traffic keeps lag under 2 seconds."]] },
  { days: 204, folders: ["checkout-web"], title: "Checkout button double submit", summary: "Users on slow networks clicked Pay twice and got charged twice. Disabled the button while the request is in flight and added an idempotency key.",
    turns: [["Some customers are charged twice. Support thinks they double click Pay.", ["Read src/checkout/PayButton.tsx", "Edit src/checkout/PayButton.tsx", "Edit src/api/payments.ts"],
      "The button stayed enabled during the request. It now disables on click, and every payment intent carries an `Idempotency-Key` generated per checkout, so a second request returns the first result instead of charging again."]] },
  { days: 190, folders: ["k8s-manifests"], title: "OOMKilled pods after JVM upgrade", summary: "Java 21 ignored the old heap flags. Set MaxRAMPercentage=75 and raised the memory limit to 1.5Gi for the ledger deployment.",
    turns: [["ledger pods keep getting OOMKilled since the Java 21 bump.", ["Read deploy/ledger.yaml", "Edit deploy/ledger.yaml"],
      "The image dropped `-Xmx` from the entrypoint, so the JVM sized its heap from the node, not the container. I set `-XX:MaxRAMPercentage=75` and raised the limit to 1.5Gi; the pods have been stable through a load test."]] },
  { days: 176, folders: ["billing-api"], title: "Rate limiting the public invoices API", summary: "Added a token bucket per API key in Redis, 100 requests per minute, with Retry-After headers and a dashboard panel.",
    turns: [["One partner is hammering /v1/invoices. Add rate limiting per API key.", ["Write src/middleware/rateLimit.ts", "Edit src/routes/invoices.ts", "Bash npm test"],
      "Added a Redis token bucket keyed by API key: 100 requests a minute with a burst of 20. Limited requests get `429` and a `Retry-After` header. Limits are configurable per key in the `api_keys` table."]] },
  { days: 160, folders: ["terraform", "k8s-manifests"], title: "Move ingress to AWS Load Balancer Controller", summary: "Replaced the in-tree ELB annotations with ALB ingress classes, kept the old hostnames, and cut DNS over with a 5 minute TTL.",
    turns: [["We need to migrate off the classic ELBs before AWS retires them.", ["Write modules/alb-controller/main.tf", "Edit ingress/checkout.yaml", "Bash kubectl diff -f ingress/"],
      "The AWS Load Balancer Controller is installed with IRSA, and every ingress now uses the `alb` class. Hostnames are unchanged; I lowered the Route53 TTL to 5 minutes for the cutover."]] },
  { days: 148, folders: ["runbooks"], title: "Runbook: refunds stuck in pending", summary: "Wrote the on-call runbook for refunds that never leave pending: how to find them, the SQL to check the ledger, and when to page payments.",
    turns: [["Write a runbook for refunds stuck in pending, from last week's incident.", ["Write refunds-stuck-pending.md"],
      "The runbook covers detection (the `refunds_pending_age` alert), the SQL to compare Stripe and ledger states, the safe replay command, and when to escalate to the payments on-call."]] },
  { days: 139, folders: ["ci-scripts", "terraform"], title: "Flaky terraform plan in CI", summary: "Plans failed randomly on provider downloads. Added a shared plugin cache and pinned provider versions in the lock file.",
    turns: [["terraform plan fails in CI about 1 in 5 runs with 'Failed to install provider'.", ["Read ci/plan.sh", "Edit ci/plan.sh", "Bash terraform providers lock"],
      "Each job downloaded providers from scratch and the registry sometimes timed out. `TF_PLUGIN_CACHE_DIR` now points at a cached volume and the lock file pins hashes for darwin and linux."]] },
  { days: 127, folders: ["billing-api", "ledger-worker"], title: "Currency rounding in multi-currency invoices", summary: "JPY and KWD were rounded to two decimals. Switched to minor units from ISO 4217 and added property tests for every currency.",
    turns: [["A Kuwaiti customer says their invoice total is off by a few fils.", ["Grep toFixed(2)", "Edit src/money.ts", "Write src/money.test.ts"],
      "Amounts were rounded with `toFixed(2)` everywhere. Money is now stored in minor units using each currency's ISO 4217 exponent (0 for JPY, 3 for KWD). A property test checks round-trips for all 160 currencies."]] },
  { days: 113, folders: ["checkout-web"], title: "Checkout bundle size regression", summary: "A date library pulled in every locale. Replaced it with Intl.DateTimeFormat; the checkout bundle shrank from 410 KB to 260 KB.",
    turns: [["Lighthouse says checkout got slow. Bundle grew a lot last sprint.", ["Bash npx vite-bundle-visualizer", "Edit src/checkout/Summary.tsx"],
      "Almost all the growth was moment-timezone with every locale. The two dates we show now use `Intl.DateTimeFormat`. The checkout chunk went from 410 KB to 260 KB gzipped."]] },
  { days: 101, folders: ["k8s-manifests", "ci-scripts"], title: "Canary deploys with Argo Rollouts", summary: "billing-api now rolls out 10% → 50% → 100% with an automatic rollback when the 5xx rate passes 1% for two minutes.",
    turns: [["Set up canary releases for billing-api.", ["Write rollouts/billing-api.yaml", "Write rollouts/analysis-5xx.yaml", "Edit ci/deploy.sh"],
      "billing-api is an Argo Rollout now: 10%, then 50%, then 100%, pausing five minutes at each step. An AnalysisTemplate queries Prometheus and aborts the rollout if the 5xx rate stays above 1% for two minutes."]] },
  { days: 92, folders: ["billing-api"], title: "Postgres connection pool exhaustion", summary: "Long transactions held connections during Stripe calls. Moved the external call outside the transaction and capped the pool per pod.",
    turns: [["We hit 'remaining connection slots are reserved' at peak.", ["Grep BEGIN", "Read src/invoices/finalize.ts", "Edit src/invoices/finalize.ts"],
      "`finalizeInvoice` opened a transaction and then called Stripe inside it, holding a connection for up to 8 seconds. The Stripe call now happens first; the transaction only writes. Pool size is 10 per pod, behind PgBouncer."]] },
  { days: 80, folders: ["terraform"], title: "RDS upgrade to Postgres 16", summary: "Blue/green deployment for the billing database. Checked extensions, ran the switchover at 2am, 40 seconds of read-only.",
    turns: [["Plan the RDS upgrade from Postgres 13 to 16 with minimal downtime.", ["Read modules/rds/main.tf", "Edit modules/rds/main.tf", "Bash terraform plan"],
      "I used RDS blue/green deployments. `pg_stat_statements` and `pgcrypto` are compatible. The switchover took 40 seconds of read-only time; the old cluster is kept for 7 days for rollback."]] },
  { days: 66, folders: ["ledger-worker"], title: "Exactly-once ledger entries", summary: "Duplicate ledger rows on consumer restarts. Added a unique key on (event_id, account) and upserts so replays are harmless.",
    turns: [["After a deploy we found duplicate ledger entries.", ["Write migrations/0042_unique_event.sql", "Edit src/ledger.ts", "Bash npm test"],
      "Restarts replayed uncommitted Kafka offsets. Ledger writes are idempotent now: a unique index on `(event_id, account_id)` and `INSERT … ON CONFLICT DO NOTHING`. The duplicate rows were cleaned with a reviewed migration."]] },
  { days: 52, folders: ["checkout-web", "billing-api"], title: "3-D Secure challenge loop on Safari", summary: "Safari blocked the third-party cookie Stripe needed, so the challenge restarted forever. Moved to the redirect flow on WebKit.",
    turns: [["Safari users get stuck in a 3DS challenge loop.", ["Read src/checkout/threeDS.ts", "Edit src/checkout/threeDS.ts"],
      "The iframe challenge needs a third-party cookie that Safari blocks, so the challenge restarted. On WebKit we now use the redirect flow with `return_url`; the other browsers keep the iframe."]] },
  { days: 41, folders: ["ci-scripts", "k8s-manifests"], title: "Preview environments per pull request", summary: "Every PR on checkout-web gets a namespace with a seeded database and a URL posted to the PR; torn down when it merges.",
    turns: [["Can we get preview environments for checkout PRs?", ["Write ci/preview-up.sh", "Write ci/preview-down.sh", "Write k8s/preview/kustomization.yaml"],
      "Each PR gets a `pr-<n>` namespace from a kustomize overlay, a database seeded from fixtures, and its URL in a PR comment. A workflow on close deletes the namespace."]] },
  { days: 33, folders: ["billing-api"], title: "Tax calculation with Stripe Tax", summary: "Replaced our hand-written VAT table with Stripe Tax for EU and UK customers; invoices now show the tax breakdown.",
    turns: [["Replace our VAT table with Stripe Tax.", ["Grep vatRate", "Edit src/invoices/tax.ts", "Edit src/invoices/render.ts"],
      "Tax is now calculated by Stripe Tax using the customer's address and tax IDs. Invoices list each tax line. The old VAT table is gone; reverse charge for B2B customers works through their VAT IDs."]] },
  { days: 24, folders: ["terraform", "ci-scripts"], title: "Cost: idle NAT gateways", summary: "Three NAT gateways in staging cost more than the cluster. Staging now shares one; prod keeps one per zone.",
    turns: [["AWS bill jumped. Look for waste in the network setup.", ["Bash aws ce get-cost-and-usage", "Edit envs/staging/vpc.tf"],
      "Staging had a NAT gateway per zone carrying almost no traffic. It now shares one (`single_nat_gateway = true`), saving about $100 a month. Prod keeps one per zone for availability."]] },
  { days: 17, folders: ["runbooks", "billing-api"], title: "Postmortem: invoice emails sent twice", summary: "A retry after a timeout re-sent invoice emails. Draft postmortem plus an outbox table so emails go out once.",
    turns: [["Draft the postmortem for the duplicate invoice emails and fix the cause.", ["Write postmortems/2026-11-invoice-emails.md", "Write migrations/0051_outbox.sql", "Edit src/email/send.ts"],
      "Emails are now written to an outbox table inside the invoice transaction and sent by a worker that marks them done, so a retry cannot send twice. The postmortem draft has the timeline, impact (1,240 customers) and actions."]] },
  { days: 11, folders: ["ledger-worker", "terraform"], title: "Ledger worker autoscaling on lag", summary: "KEDA scales ledger-worker on Kafka lag between 2 and 12 replicas. Month-end peak handled without manual scaling.",
    open: true,
    turns: [["Scale ledger-worker on consumer lag instead of CPU.", ["Write k8s/keda/ledger-worker.yaml", "Edit modules/msk/main.tf"],
      "KEDA now scales ledger-worker between 2 and 12 replicas when lag passes 1,000 messages per partition. MSK gives KEDA read access through IAM."]] },
  { days: 6, folders: ["checkout-web"], title: "Apple Pay domain verification", summary: "Apple Pay disappeared on the new domain. Hosted the verification file and registered the domain with Stripe.",
    turns: [["Apple Pay button doesn't show on pay.example.com.", ["Write public/.well-known/apple-developer-merchantid-domain-association", "Bash stripe apple_pay_domains create"],
      "The new domain was never verified. The association file is served from `/.well-known/` and the domain is registered with Stripe; the button shows again in Safari."]] },
  { days: 3, folders: ["billing-api", "checkout-web"], title: "Subscription proration preview", summary: "Customers can see what an upgrade costs before confirming. Uses Stripe's upcoming invoice API with proration_date pinned.",
    open: true,
    turns: [["Show customers what a plan upgrade will cost before they confirm.", ["Write src/routes/proration.ts", "Write src/checkout/UpgradePreview.tsx"],
      "A new endpoint previews the upcoming invoice with `proration_date` pinned, so the price shown is the price charged. The upgrade dialog shows the credit, the new charge and the total."]] },
  { days: 1, folders: ["terraform", "k8s-manifests", "ci-scripts"], title: "Rotate database credentials with Secrets Manager", summary: "Moved DB passwords into Secrets Manager with 30-day rotation; pods read them through the CSI driver.",
    open: true,
    turns: [["Get DB passwords out of the k8s secrets and rotate them.", ["Write modules/db-secrets/main.tf", "Edit deploy/billing-api.yaml"],
      "Passwords live in Secrets Manager with 30-day rotation by the RDS rotation Lambda. Pods mount them through the Secrets Store CSI driver and reload on change."]] },
  { days: 0.2, folders: ["billing-api"], title: "Dunning emails for failed renewals", summary: "Three reminder emails over 10 days for failed renewals, then the subscription pauses.",
    open: true,
    turns: [["Add dunning: remind customers when a renewal payment fails.", ["Write src/dunning/schedule.ts"],
      "Failed renewals now get reminder emails on day 1, 4 and 10; on day 11 the subscription pauses instead of cancelling, so a card update resumes it."]] },
];

/** "Edit src/a.ts" -> the SDK input that tool would have had. */
function toolInput(tool: string, folder: string): Record<string, unknown> {
  const [name, ...rest] = tool.split(" ");
  const arg = rest.join(" ");
  const file_path = join(dir!, "repos", folder, arg);
  if (name === "Bash") return { command: arg };
  if (name === "Grep") return { pattern: arg };
  if (name === "Edit") return { file_path, old_string: "// before", new_string: "// after\n// fixed" };
  if (name === "Write") return { file_path, content: "// new file\n" };
  return { file_path };
}

let x = 0;
for (const s of seeds) {
  const at = now - s.days * DAY;
  const c = insertConversation(db, {
    panelId: folders[s.folders[0]!]![0], agent: "claude", agentSessionId: null, title: s.title, summary: s.summary,
    state: "done", status: "open", folderIds: s.folders, x: (x++ % 4) * 400, y: Math.floor(x / 4) * 260, isApp: false, closedAt: null,
  }, at);
  s.turns.forEach(([prompt, tools, reply], i) => {
    const t = at + i * 600_000;
    insertMessage(db, { convId: c.id, turn: i + 1, role: "user", text: prompt, raw: null }, t);
    // stored the way the runtime stores SDK messages: one assistant message with tool_use blocks, one user message with results
    const uses = tools.map((tool, j) => ({ type: "tool_use", id: `${c.id}-${i}-${j}`, name: tool.split(" ")[0]!, input: toolInput(tool, s.folders[0]!) }));
    const asking = { type: "assistant", uuid: crypto.randomUUID(), message: { content: uses } };
    const results = { type: "user", uuid: crypto.randomUUID(), message: { content: uses.map((u) => ({ type: "tool_result", tool_use_id: u.id, content: "OK" })) } };
    tools.forEach((tool) => insertMessage(db, { convId: c.id, turn: i + 1, role: "tool", text: tool, raw: asking }, t + 20_000));
    uses.forEach(() => insertMessage(db, { convId: c.id, turn: i + 1, role: "tool", text: "OK", raw: results }, t + 40_000));
    const answer = { type: "assistant", uuid: crypto.randomUUID(), message: { content: [{ type: "text", text: reply }] } };
    insertMessage(db, { convId: c.id, turn: i + 1, role: "assistant", text: reply, raw: answer }, t + 300_000);
  });
  const end = at + s.turns.length * 600_000;
  updateConversation(db, c.id, s.open ? {} : { status: "closed", closedAt: end }, end);
}
console.log(`seeded ${seeds.length} conversations into ${dir}`);
