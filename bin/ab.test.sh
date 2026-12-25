#!/bin/bash
# Tests ab.mjs against a temp copy of board.ts (AB_NO_SERVER=1), never the live file.
set -u
AB="$(dirname "$0")/ab.mjs"; SRC="${1:-$(dirname "$0")/../app/src/data/board.ts}"
T=$(mktemp -d); mkdir -p "$T/app/src/data"; cp "$SRC" "$T/app/src/data/board.ts"
cp "$(dirname "$0")/../app/src/data/payroll.ts" "$T/app/src/data/payroll.ts"
export AB_FILE="$T/app/src/data/board.ts" AB_PAYROLL_FILE="$T/app/src/data/payroll.ts" AB_NO_SERVER=1
# The hot/unhot event log too (its folder does not exist yet: ab creates it).
export AB_EVENTS_FILE="$T/data/events.jsonl"
export AB_GH="$T/gh"
cat > "$AB_GH" <<'GH'
#!/bin/bash
if [[ $1 == api ]]; then
  if [[ -n ${FAKE_GH_LOG:-} ]]; then printf '%s\n' "$*" >> "$FAKE_GH_LOG"; fi
  if [[ $2 == rate_limit ]]; then echo "{\"resources\":{\"graphql\":{\"reset\":${FAKE_GH_RESET:-0}},\"core\":{\"reset\":${FAKE_GH_RESET:-0}}}}"; exit 0; fi
  if [[ -n ${FAKE_GH_REST_FAIL:-} ]]; then echo "fixture: REST down" >&2; exit 1; fi
  if [[ -n ${FAKE_GH_REST_RATELIMIT:-} ]]; then echo "gh: API rate limit exceeded for user ID 1320941. (HTTP 403)" >&2; exit 1; fi
  if [[ $2 == graphql ]]; then
    if [[ -n ${FAKE_GH_GRAPHQL_FAIL:-} ]]; then echo "fixture: graphql down" >&2; exit 1; fi
    if [[ -n ${FAKE_GH_THREADS:-} ]]; then printf '%s\n' "$FAKE_GH_THREADS"; else echo '{"data":{"repository":{"pullRequest":{"state":"OPEN","baseRefName":"dev","labels":{"nodes":[]},"reviewThreads":{"nodes":[]}}}}}'; fi
    exit 0
  fi
  case "$2" in
    */pulls/${FAKE_GH_MERGED:-x}) echo '{"state":"closed","merged_at":"2026-12-04T23:21:07Z","closed_at":"2026-12-04T23:21:07Z"}' ;;
    */pulls/*) echo '{"state":"open","merged_at":null,"closed_at":null}' ;;
    */pulls\?*) echo '[]' ;;
    *) exit 2 ;;
  esac
  exit 0
fi
[[ $1 == pr ]] || exit 2
# FAKE_GH_RATELIMIT_ONCE: a file; the first pr call removes it and is rate limited, later ones are not.
if [[ -n ${FAKE_GH_RATELIMIT_ONCE:-} && -f $FAKE_GH_RATELIMIT_ONCE ]]; then rm "$FAKE_GH_RATELIMIT_ONCE"; FAKE_GH_RATELIMIT=1; fi
if [[ -n ${FAKE_GH_RATELIMIT:-} ]]; then echo "GraphQL: API rate limit already exceeded for user ID 1320941." >&2; exit 1; fi
if [[ -n ${FAKE_GH_LOG:-} ]]; then printf '%s\n' "$*" >> "$FAKE_GH_LOG"; fi
case "$2" in
  view)
    if [[ $3 == "${FAKE_GH_FAIL:-}" ]]; then echo "fixture: PR lookup failed" >&2; exit 1; fi
    if [[ $3 == "${FAKE_GH_MERGED:-}" ]]; then
      echo '{"state":"MERGED","mergedAt":"2026-12-04T23:21:07Z"}'
    elif [[ $3 == "${FAKE_GH_CLOSED:-}" ]]; then
      echo '{"state":"CLOSED","closedAt":"2026-12-04T22:00:00Z"}'
    else
      echo '{"state":"OPEN"}'
    fi ;;
  list) printf '%s\n' "${FAKE_GH_LIST:-[]}" ;;
  *) exit 2 ;;
esac
GH
chmod +x "$AB_GH"
pass=0; fail=0
t() { local want=$1; shift; local name=$1; shift; out=$("$@" 2>&1); got=$?; if [ "$got" = "$want" ]; then pass=$((pass+1)); echo "PASS $name"; else fail=$((fail+1)); echo "FAIL $name (exit $got, want $want): $out"; fi; }
# Every raise must say whether the card blocks something; test cards built on CTX block nothing.
CHECKED='"checked_against":["plans/test.md"]'
CTX='"context":"Test card for the ab checks, standing in for a real ticket that needs a call.","blocking":false,'"$CHECKED"
D='{"id":"t-one","title":"Test one",'"$CTX"',"question":"Q?","what_happens_after":"A.","options":[{"id":"a","label":"A"},{"id":"b","label":"B"}],"link":"https://github.com/ROWSHR/rows-backend/pull/1"}'
t 0 "raise prints card"            node "$AB" raise "$D"
t 0 "Mermaid diagram payloads and re-raises" node - "$AB" "$D" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { openSync, closeSync, readFileSync, unlinkSync } = require("node:fs");
const [ab, payload] = process.argv.slice(2);
const card = { ...JSON.parse(payload), id: "t-diagram", title: "Mermaid workflow preview", question: "Show the workflow diagram?" };
const source = "flowchart TD\n  A --> B";
const outputPath = process.env.AB_FILE + ".diagram-test-output";

function run(command, fields, status = 0) {
  // Capture output in a file so the test also works in sandboxes that restrict child process pipes.
  const output = openSync(outputPath, "w");
  try {
    const result = spawnSync(process.execPath, [ab, command, JSON.stringify({ ...card, ...fields })],
      { stdio: ["ignore", output, output] });
    if (result.error) throw result.error;
    const text = readFileSync(outputPath, "utf8");
    assert.equal(result.status, status, text);
    return JSON.parse(text);
  } finally {
    closeSync(output);
    unlinkSync(outputPath);
  }
}

function storedCard() {
  const board = readFileSync(process.env.AB_FILE, "utf8");
  const json = board.split("/* BOARD-JSON-START */")[1].split("/* BOARD-JSON-END */")[0];
  return JSON.parse(json).decisions.find(({ id }) => id === card.id);
}

assert.equal(run("lint-card", { diagram: " \n" + source + "\n " }).ok, true);
assert.equal(run("lint-card", { diagram: " " + "x".repeat(4000) + "\n" }).ok, true);
assert.match(run("lint-card", { diagram: 42 }, 2).error, /diagram.*string/);
assert.match(run("lint-card", { diagram: "x".repeat(4001) }, 2).error, /diagram.*4000/);
run("raise", { diagram: " \n" + source + "\n " });
assert.equal(storedCard().diagram, source);
run("raise", {});
assert.equal(storedCard().diagram, source);
for (const diagram of [null, ""]) {
  run("raise", { diagram });
  assert.equal(Object.hasOwn(storedCard(), "diagram"), false);
  run("raise", { diagram: source });
}
run("raise", { diagram: null });

const fence = "```";
const mermaidBlock = [
  fence + "MeRmAiD",
  source,
  "  %% Diagram labels can contain periods. ".repeat(20),
  "  %% Another diagram comment.",
  "  %% One more comment.",
  fence,
].join("\r\n");
const context = card.context + "\r\n" + mermaidBlock + "\r\nReview before rolling out.";
assert.ok(context.length > 600);
assert.equal(run("lint-card", { context }).ok, true);
assert.match(run("lint-card", { context: "Short prose.\r\n" + mermaidBlock }, 2).error, /context needs at least 6 plain words/);
assert.match(run("lint-card", { context: "First sentence. Second sentence.\r\n" + mermaidBlock + "\r\nThird sentence. Fourth sentence." }, 2).error, /context has 4 sentences/);
assert.match(run("lint-card", { context: "word ".repeat(121) + "\r\n" + mermaidBlock }, 2).error, /context.*600 or fewer/);
assert.match(run("lint-card", { context: context.replace(fence + "\r\nReview", "x".repeat(4600) + "\r\n" + fence + "\r\nReview") }, 2).error, /context.*4600 or fewer/);
JS
t 0 "card has title+footer"        bash -c "node '$AB' raise '$D' | grep -q 'Also on your Action Board' "
t 0 "open lists it"                bash -c "node '$AB' open | grep -q t-one"
t 2 "raise without title refused"  node "$AB" raise '{"id":"t-two",'"$CTX"',"question":"Q","what_happens_after":"A","options":[{"id":"a","label":"A"}]}'
t 2 "raise unknown field refused"  node "$AB" raise '{"id":"t-two","title":"Test two",'"$CTX"',"question":"Q","what_happens_after":"A","options":[{"id":"a","label":"A"}],"links":"x"}'
t 2 "reserved custom option"       node "$AB" raise '{"id":"t-two","title":"Test two",'"$CTX"',"question":"Q","what_happens_after":"A","options":[{"id":"custom","label":"A"}]}'
t 1 "check: chat card missing from board"  node "$AB" check --chat t-one,never-raised
t 1 "check: board-only decision"           node "$AB" check --chat ""
# make the temp board deterministic: only t-one open
node -e 'const fs=require("fs"),f=process.env.AB_FILE,s=fs.readFileSync(f,"utf8"),A="/* BOARD-JSON-START */",i=s.indexOf(A)+A.length,j=s.indexOf("/* BOARD-JSON-END */");const b=JSON.parse(s.slice(i,j));b.decisions=b.decisions.filter(d=>d.answer||d.id==="t-one");fs.writeFileSync(f,s.slice(0,i)+"\n"+JSON.stringify(b,null,2)+"\n"+s.slice(j))'
t 0 "check: chat and board agree"          node "$AB" check --chat t-one
t 0 "answer via app"               node "$AB" answer t-one a --by app --at 2026-11-10T17:00:00.000Z
t 0 "answer retry is idempotent"   bash -c "node '$AB' answer t-one b --by chat | grep -q already-answered"
t 4 "re-raise answered refused"    node "$AB" raise "$D"
t 1 "check: answered chat card flagged"   node "$AB" check --chat t-one
t 0 "clear"                        node "$AB" clear t-one --reason "test"
t 4 "re-raise cleared refused"     node "$AB" raise "$D"
t 0 "board still parses"           node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const b=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */")));if(!Array.isArray(b.decisions)||!b.glance)process.exit(1)'
t 0 "glance without parked"        bash -c "echo '{\"waiting\":[],\"tickets\":[]}' | node '$AB' glance | grep -q '\"counts\":{\"waiting\":0,\"tickets\":0,\"others\":0}'"
t 0 "glance with empty parked"     bash -c "echo '{\"waiting\":[],\"parked\":[],\"tickets\":[]}' | node '$AB' glance"
t 0 "written glance has no parked key"  node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const g=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */"))).glance;if(JSON.stringify(Object.keys(g))!==JSON.stringify(["waiting","tickets","others"]))process.exit(1)'
SUM=$(cksum < "$AB_FILE")
t 2 "glance with non-empty parked refused"  bash -c "echo '{\"waiting\":[],\"parked\":[{\"title\":\"P\"}],\"tickets\":[]}' | node '$AB' glance"
t 0 "parked refusal says use ab raise"      bash -c "echo '{\"waiting\":[],\"parked\":[{\"title\":\"P\"}],\"tickets\":[]}' | node '$AB' glance 2>&1 | grep -q 'glance.parked is retired: raise those as decisions with \"ab raise\" instead'"
t 2 "glance with non-array parked refused"  bash -c "echo '{\"waiting\":[],\"parked\":{},\"tickets\":[]}' | node '$AB' glance"
t 0 "parked refusals leave board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
# others: someone else's PR involving Ethan. Optional (missing = []); each item exactly {title, author, who, link}.
gget() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";console.log(JSON.stringify(JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */"))).glance.others))'; }
OK1='{"title":"Payroll tax tiers","author":"Allen","who":"Your review requested","link":"https://github.com/ROWSHR/rows-backend/pull/1800"}'
OK2='{"title":"Billing banner","author":"Cally","who":"Allen'"'"'s fixes","link":"http://example.com/pr/2"}'
echo '{"waiting":[],"tickets":[],"others":['"$OK1,$OK2"']}' > "$T/others.json"
t 0 "glance with others: counts include others"  bash -c "node '$AB' glance < '$T/others.json' | grep -q '\"counts\":{\"waiting\":0,\"tickets\":0,\"others\":2}'"
t 0 "  ...file has them, in order"   test "$(gget)" = "[$OK1,$OK2]"
t 0 "check reports the others count" bash -c "node '$AB' check | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));if(JSON.stringify(r.counts)!==JSON.stringify({waiting:0,tickets:0,others:2}))process.exit(1)'"
t 0 "glance without others: others becomes []"  bash -c "echo '{\"waiting\":[],\"tickets\":[]}' | node '$AB' glance | grep -q '\"others\":0}'"
t 0 "  ...file has others []"        test "$(gget)" = "[]"
# A board written before others existed: check passes and counts others as 0.
node -e 'const fs=require("fs"),f=process.env.AB_FILE,s=fs.readFileSync(f,"utf8"),A="/* BOARD-JSON-START */",i=s.indexOf(A)+A.length,j=s.indexOf("/* BOARD-JSON-END */");const b=JSON.parse(s.slice(i,j));delete b.glance.others;fs.writeFileSync(f,s.slice(0,i)+"\n"+JSON.stringify(b,null,2)+"\n"+s.slice(j))'
t 0 "check on a board without others exits 0"  node "$AB" check
t 0 "  ...and reports others 0"      bash -c "node '$AB' check | grep -q '\"others\": 0'"
SUM=$(cksum < "$AB_FILE")
oth() { echo '{"waiting":[],"tickets":[],"others":'"$1"'}' | node "$AB" glance; }
t 2 "others not an array refused"    oth '{}'
t 0 "  ...error says so"             bash -c "$(declare -f oth); AB='$AB' oth '\"x\"' 2>&1 | grep -qF 'ab: glance.others must be an array'"
t 2 "others item missing author"     oth '[{"title":"T","who":"W","link":"https://x.y/1"}]'
t 0 "  ...error names the item and key"  bash -c "$(declare -f oth); AB='$AB' oth '[$OK1,{\"title\":\"T\",\"who\":\"W\",\"link\":\"https://x.y/1\"}]' 2>&1 | grep -qF 'ab: glance.others[1].author must be a non-blank string'"
t 2 "others item blank who"          oth '[{"title":"T","author":"A","who":"  ","link":"https://x.y/1"}]'
t 2 "others item extra key"          oth '[{"title":"T","author":"A","who":"W","link":"https://x.y/1","status":"Open"}]'
t 0 "  ...error names the key"       bash -c "$(declare -f oth); AB='$AB' oth '[{\"title\":\"T\",\"author\":\"A\",\"who\":\"W\",\"link\":\"https://x.y/1\",\"status\":\"Open\"}]' 2>&1 | grep -qF 'ab: glance.others[0] has unknown key status'"
t 2 "others item non-http link"      oth '[{"title":"T","author":"A","who":"W","link":"ftp://x.y/1"}]'
t 0 "  ...error names the link"      bash -c "$(declare -f oth); AB='$AB' oth '[{\"title\":\"T\",\"author\":\"A\",\"who\":\"W\",\"link\":\"x.y/1\"}]' 2>&1 | grep -qF 'ab: glance.others[0].link must start with http:// or https://'"
t 2 "others item non-string title"   oth '[{"title":3,"author":"A","who":"W","link":"https://x.y/1"}]'
for bad in '"PR"' 'null' '[]' '3'; do
  t 2 "others item $bad (not an object) refused"  oth "[$bad]"
done
t 0 "others refusals leave board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
N='{"id":"t-nocustom","title":"No custom",'"$CTX"',"question":"Q?","what_happens_after":"A.","options":[{"id":"a","label":"A"}],"allowCustom":false}'
t 0 "raise allowCustom:false"      node "$AB" raise "$N"
SUM=$(cksum < "$AB_FILE")
t 2 "blank custom answer refused" node "$AB" answer t-nocustom --custom "   " --by chat
t 0 "refusal leaves board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
t 0 "custom answer accepted when allowCustom is false"  bash -c "node '$AB' answer t-nocustom --custom '  my own  ' --by chat | grep -qF '\"custom_text\":\"my own\"'"
# details: optional structure under the question
board() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const b=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */")));const d=b.decisions.find(x=>x.id===process.argv[1]);console.log(!d?"MISSING":"details" in d?JSON.stringify(d.details):"absent")' "$1"; }
DET='["Reads CRM contacts nightly",{"label":"Defaults","items":["Sync every 24h","Read-only"]},{"label":"Tradeoffs","ordered":true,"items":["Cheaper","Slower to show changes"]}]'
dec() { echo '{"id":"'"$1"'","title":"CRM sync details",'"$CTX"',"question":"Turn on CRM sync?","what_happens_after":"Six turns it on.","options":[{"id":"a","label":"A"}],"details":'"$2"'}'; }
t 0 "raise with details"           node "$AB" raise "$(dec t-details "$DET")"
t 0 "details written to board"     test "$(board t-details)" = "$DET"
t 0 "card carries details as text" bash -c "node '$AB' raise '$(dec t-details "$DET")' | grep -qF '\"details\": \"- Reads CRM contacts nightly\\nDefaults:\\n- Sync every 24h\\n- Read-only\\nTradeoffs:\\n1. Cheaper\\n2. Slower to show changes\"'"
P='{"id":"t-plain","title":"Plain card",'"$CTX"',"question":"Q?","what_happens_after":"A.","options":[{"id":"a","label":"A"}]}'
t 0 "card without details has no details key"   bash -c "! node '$AB' raise '$P' | grep -q details"
t 0 "raise without details writes no details key"  test "$(board t-plain)" = "absent"
SUM=$(cksum < "$AB_FILE")
for bad in '"text"' '{}' '[]' '[""]' '["  "]' '[3]' '[null]' '[["a"]]' '[{"items":["x"]}]' '[{"label":"","items":["x"]}]' '[{"label":"L"}]' '[{"label":"L","items":[]}]' '[{"label":"L","items":"x"}]' '[{"label":"L","items":["x",""]}]' '[{"label":"L","items":[1]}]' '[{"label":"L","items":["x"],"ordered":"yes"}]' '[{"label":"L","items":["x"],"extra":1}]'; do
  t 2 "details $bad refused"       node "$AB" raise "$(dec t-bad "$bad")"
done
t 0 "details refusal says why"     bash -c "node '$AB' raise '$(dec t-bad '[{"label":"L","items":["x"],"extra":1}]')' 2>&1 | grep -q 'details\[0\] has unknown key extra'"
t 0 "details refusals leave board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
# Plain words: context required, no vague question, title more than an id. Refusals exit 2 and leave board.ts alone.
OLD='{"id":"rows5054-old","title":"ROWS-5054","link":"https://linear.app/rows/issue/ROWS-5054","question":"What should happen to the ticket?","what_happens_after":"ExampleBot acts on your pick.","options":[{"id":"cancel","label":"Cancel"}],"blocking":false,'"$CHECKED"'}'
GOODCTX='"context":"Ticket ROWS-5054 asks for a required asterisk on the Address field of the employee emergency contact form. Product (Example) says Address is optional, so the ticket asks for something product does not want."'
withctx() { echo "$OLD" | sed "s/\"question\"/$GOODCTX,\"question\"/"; }
SUM=$(cksum < "$AB_FILE")
t 2 "old ROWS-5054 card refused"            node "$AB" raise "$OLD"
t 0 "old card refusal names context"        bash -c "node '$AB' raise '$OLD' 2>&1 | grep -q '^ab: context is required'"
t 2 "old card with context still refused"   node "$AB" raise "$(withctx)"
t 0 "refusal names the vague question"      bash -c "node '$AB' raise '$(withctx)' 2>&1 | grep -qF 'ab: question: \"the ticket\" is vague. Name the thing in plain words, for example \"the Emergency contact Address asterisk ticket\".'"
FIXQ=$(withctx | sed 's/What should happen to the ticket?/Close the emergency contact Address asterisk ticket?/')
t 2 "id-only title refused"                 node "$AB" raise "$FIXQ"
t 0 "refusal names the title"               bash -c "node '$AB' raise '$FIXQ' 2>&1 | grep -qF 'ab: title: \"ROWS-5054\" is only an id. Add plain words saying what it is, for example \"ROWS-1234 Emergency contact Address asterisk\".'"
for q in "Should the PR be merged?" "Send it back to Example?" "Ship that?" "Merge this pull request"; do
  t 2 "vague question refused: $q"        node "$AB" raise "$(echo "$FIXQ" | sed "s/Close the emergency contact Address asterisk ticket?/$q/")"
done
GOOD=$(echo "$FIXQ" | sed 's/"id":"rows5054-old","title":"ROWS-5054"/"id":"rows5054-close","title":"ROWS-5054 Emergency contact Address asterisk"/')
for c in '"context":"ROWS-5054 https://x.y/z fix"' '"context":"One. Two. Three. Four five six seven."' '"context":"   "' '"context":3' "\"context\":\"$(printf 'word %.0s' $(seq 121))\""; do
  BAD=$(echo "$GOOD" | sed "s|$GOODCTX|$c|")
  t 2 "bad context refused: ${c:0:50}"    node "$AB" raise "$BAD"
  t 0 "  ...and the error names context"  bash -c "node '$AB' raise '$BAD' 2>&1 | grep -q '^ab: context'"
done
t 0 "plain-words refusals leave board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
t 0 "good ROWS-5054 card raised"            node "$AB" raise "$GOOD"
t 0 "card leads with title, context, question"  bash -c "node '$AB' raise '$GOOD' | node -e 'const c=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\")).card;if(Object.keys(c).slice(0,3).join()!==\"title,context,question\"||!c.context.startsWith(\"Ticket ROWS-5054 asks\"))process.exit(1)'"
t 0 "context stored on the board"           node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const d=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */"))).decisions.find(x=>x.id==="rows5054-close");if(!d.context.startsWith("Ticket ROWS-5054 asks"))process.exit(1)'
# lint: open decisions only; legacy cards still load.
seed() { node -e 'const fs=require("fs"),f=process.env.AB_FILE,s=fs.readFileSync(f,"utf8"),A="/* BOARD-JSON-START */",i=s.indexOf(A)+A.length,j=s.indexOf("/* BOARD-JSON-END */");const b=JSON.parse(s.slice(i,j));b.decisions=JSON.parse(process.argv[1]);fs.writeFileSync(f,s.slice(0,i)+"\n"+JSON.stringify(b,null,2)+"\n"+s.slice(j))' "$1"; }
base='"card_ref":null,"what_happens_after":"A.","options":[{"id":"a","label":"A"}],"created_at":"2026-11-10T09:00:00.000Z"'
ok='"context":"Ticket ROWS-5054 asks for a required asterisk on the emergency contact Address field."'
ans='"answer":{"answer":"a","answer_label":"A","answered_by":"chat","answered_at":"2026-11-10T10:00:00.000Z"}'
tt='"title":"Address asterisk ticket"'
seed "[{\"id\":\"l-noctx\",$tt,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"l-vague\",$tt,$ok,\"question\":\"What should happen to the ticket?\",$base},{\"id\":\"l-answered\",\"question\":\"Ship it?\",$base,$ans},{\"id\":\"l-good\",$tt,$ok,\"question\":\"Close the Address asterisk ticket?\",$base}]"
t 1 "lint: failing open cards exit 1"       node "$AB" lint
t 0 "lint: flags no-context and vague, skips answered and good"  bash -c "node '$AB' lint | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));const f=Object.fromEntries(r.failing.map(x=>[x.id,x.problems.join()]));if(r.ok!==false||Object.keys(f).join()!==\"l-noctx,l-vague\"||!/^context is required/.test(f[\"l-noctx\"])||!/^question: \"the ticket\" is vague/.test(f[\"l-vague\"]))process.exit(1)'"
seed "[{\"id\":\"l-answered\",\"question\":\"Ship it?\",$base,$ans},{\"id\":\"l-good\",$tt,$ok,\"question\":\"Close the Address asterisk ticket?\",$base}]"
t 0 "lint: clean board exits 0"             bash -c "node '$AB' lint | grep -q '\"failing\": \[\]'"
# Title: required, stored first after id, shown bold on the card. Lint checks it on open cards; backfill-titles fills old ones.
lprob() { node "$AB" lint | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8"));const d=r.failing.find(x=>x.id===process.argv[1]);console.log(d?d.problems.join("|"):"none")' "$1"; }
seed "[{\"id\":\"l-notitle\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"l-blank\",\"title\":\"  \",$ok,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"l-long\",\"title\":\"$(printf 'x%.0s' $(seq 61))\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"l-multi\",\"title\":\"Address asterisk\\nticket\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"l-idonly\",\"title\":\"ROWS-5054 ticket\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"l-answered\",\"question\":\"Ship it?\",$base,$ans}]"
t 1 "lint: open card with no title exits 1"  node "$AB" lint
for id in l-notitle l-blank l-long l-multi l-idonly; do
  t 0 "  ...$id has a problem starting \"title\""  bash -c "$(declare -f lprob); AB='$AB' lprob $id | grep -q '^title'"
done
t 0 "  ...answered card without a title is not flagged"  test "$(lprob l-answered)" = "none"
seed "[{\"id\":\"l-notitle\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"l-answered\",\"question\":\"Ship it?\",$base,$ans}]"
t 1 "lint: card with no title fails before backfill"  node "$AB" lint
t 0 "backfill-titles fixes it"              bash -c "echo '{\"l-notitle\":\"Address asterisk ticket\"}' | node '$AB' backfill-titles >/dev/null"
t 0 "  ...and lint exits 0 after"           node "$AB" lint
# Concurrency: 20 raises + 20 glances at once must not corrupt board.ts or lose a raise.
R='"context":"Concurrency test card standing in for a real ticket that needs a call.","what_happens_after":"Nothing happens.","options":[{"id":"a","label":"A"}],"blocking":false,'"$CHECKED"
pids=()
for n in $(seq 1 20); do
  node "$AB" raise '{"id":"t-race-'$n'","title":"Race case'$n'","question":"Choose outcome'$n'?",'"$R"'}' >/dev/null 2>&1 & pids+=($!)
  echo '{"waiting":[],"tickets":[]}' | node "$AB" glance >/dev/null 2>&1 & pids+=($!)
done
codes=""; for p in "${pids[@]}"; do wait "$p"; codes="$codes$?"; done
t 0 "race: all 40 parallel writes exit 0"   test "$codes" = "$(printf '0%.0s' $(seq 40))"
t 0 "race: one END marker, JSON parses, all 20 raised ids present"  node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */",Z="/* BOARD-JSON-END */";if(s.split(Z).length!==2)throw "END markers: "+(s.split(Z).length-1);const ids=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf(Z))).decisions.map(d=>d.id);const miss=[...Array(20)].map((_,n)=>"t-race-"+(n+1)).filter(x=>!ids.includes(x));if(miss.length)throw "lost: "+miss'
t 0 "race: no temp files or lock left"      test -z "$(ls "$(dirname "$AB_FILE")" | grep -E '\.tmp$|\.lock$')"
# Corrupt board (stale duplicate tail after END): raise refuses with exit 2 and no write; open/check report it.
C="$T/c/app/src/data/board.ts"; mkdir -p "$(dirname "$C")"; cp "$AB_FILE" "$C"; tail -c 300 "$AB_FILE" >> "$C"; SUM=$(cksum < "$C")
t 2 "corrupt board: raise refused"          env AB_FILE="$C" node "$AB" raise "$P"
t 0 "  ...error names the problem and file" bash -c "AB_FILE='$C' node '$AB' raise '$P' 2>&1 | grep -qF 'board is corrupt: 1 BOARD-JSON-START and 2 BOARD-JSON-END markers (need exactly one each) in $C'"
t 0 "  ...board.ts unchanged"               test "$(cksum < "$C")" = "$SUM"
t 1 "corrupt board: check exits 1"          env AB_FILE="$C" node "$AB" check
t 0 "  ...check lists it as a problem"      bash -c "AB_FILE='$C' node '$AB' check | grep -q 'board is corrupt: 1 BOARD-JSON-START and 2 BOARD-JSON-END'"
t 0 "  ...open lists it as a problem"       bash -c "AB_FILE='$C' node '$AB' open | grep -q 'board is corrupt'"
echo '/* BOARD-JSON-START */ {} /* BOARD-JSON-END */ ; export const x = 1' > "$C"
t 2 "text after END refused"                env AB_FILE="$C" node "$AB" lint
# Lock: a stale one (>30s) is cleared; a fresh held one makes the write wait, then succeed after release.
mkdir "$AB_FILE.lock"; node -e 'const t=Date.now()/1000-60;require("fs").utimesSync(process.argv[1],t,t)' "$AB_FILE.lock"
t 0 "stale lock cleared"                    bash -c "echo '{\"waiting\":[],\"tickets\":[]}' | node '$AB' glance"
t 0 "  ...and released after the write"     test ! -e "$AB_FILE.lock"
mkdir "$AB_FILE.lock"; (sleep 1; rmdir "$AB_FILE.lock") &
ms() { node -e 'console.log(Date.now())'; }; start=$(ms)
t 0 "held lock: write waits, then succeeds" bash -c "echo '{\"waiting\":[],\"tickets\":[]}' | node '$AB' glance"
t 0 "  ...after the lock was released (>=900ms)"  test $(( $(ms) - start )) -ge 900
wait
# Stamps: a new raise sets created_at and updated_at to the same instant ("added"); a re-raise keeps created_at and moves
# updated_at later; answer moves it again. updated_at is ab's to set, so raise refuses it as input.
dget() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const d=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */"))).decisions.find(x=>x.id===process.argv[1]);console.log(!d?"MISSING":d[process.argv[2]]??"absent")' "$1" "$2"; }
iso() { node -e 'const v=process.argv[1];if(Number.isNaN(Date.parse(v))||!v.endsWith("Z"))process.exit(1)' "$1"; }
ST='{"id":"t-stamp","title":"Stamp card",'"$CTX"',"question":"Set the timestamp to noon?","what_happens_after":"A.","options":[{"id":"a","label":"A"}]}'
t 0 "stamp: raise a new card"               node "$AB" raise "$ST"
C0=$(dget t-stamp created_at); U0=$(dget t-stamp updated_at)
t 0 "  ...created_at is ISO UTC"            iso "$C0"
t 0 "  ...updated_at equals created_at"     test "$U0" = "$C0"
t 0 "stamp: re-raise the open card"         node "$AB" raise "$ST"
U1=$(dget t-stamp updated_at)
t 0 "  ...keeps created_at"                 test "$(dget t-stamp created_at)" = "$C0"
t 0 "  ...sets a later updated_at"          node -e 'const [a,b]=process.argv.slice(1);if(!(Date.parse(b)>Date.parse(a)))process.exit(1)' "$U0" "$U1"
t 0 "stamp: answer"                         node "$AB" answer t-stamp a --by chat --at 2026-11-10T17:00:00.000Z
U2=$(dget t-stamp updated_at)
t 0 "  ...keeps created_at"                 test "$(dget t-stamp created_at)" = "$C0"
t 0 "  ...sets updated_at to now, later than the re-raise"  node -e 'const [a,b]=process.argv.slice(1);if(!(Date.parse(b)>Date.parse(a))||Date.now()-Date.parse(b)>60000)process.exit(1)' "$U1" "$U2"
SUM=$(cksum < "$AB_FILE")
t 2 "raise with updated_at input refused"   node "$AB" raise '{"id":"t-stamp2","title":"Stamp card two",'"$CTX"',"question":"Ship the second stamp card?","what_happens_after":"A.","options":[{"id":"a","label":"A"}],"updated_at":"2026-11-10T09:00:00.000Z"}'
t 0 "  ...error names updated_at"           bash -c "node '$AB' raise '{\"id\":\"t-stamp2\",\"updated_at\":\"x\"}' 2>&1 | grep -q '^ab: unknown field updated_at'"
t 0 "  ...board.ts unchanged"               test "$(cksum < "$AB_FILE")" = "$SUM"
# Re-raise of an open id updates the card in place: same slot, no duplicate, new text and labels, same option ids,
# created_at kept (even when the re-raise passes one), updated_at moved to now, stored and printed card have the new title.
dx() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const ds=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */"))).decisions;const i=ds.findIndex(x=>x.id===process.argv[1]);console.log(JSON.stringify({n:ds.filter(x=>x.id===process.argv[1]).length,i,d:ds[i]}))' "$1"; }
IPCTX='"context":"In place test card standing in for a real ticket that needs a call."'
IP1='{"id":"t-inplace","title":"In place card",'"$IPCTX"',"question":"Ship the in place test card?","what_happens_after":"Six ships it.","options":[{"id":"go","label":"Go"},{"id":"hold","label":"Hold"}],"blocking":false,'"$CHECKED"'}'
IP2='{"id":"t-inplace","title":"Reworded in place card","context":"Reworded context for the in place card, now saying plainly what changed and why.","question":"Ship the reworded in place test card today?","what_happens_after":"Six ships it today and posts a note.","options":[{"id":"go","label":"Ship it today"},{"id":"hold","label":"Hold until Monday"}],"blocking":false,'"$CHECKED"',"created_at":"2020-01-01T00:00:00.000Z"}'
nb() { echo '{"id":"'"$1"'","title":"Neighbour '"${1//-/}"'",'"$IPCTX"',"question":"Select outcome'"${1//-/}"'?","what_happens_after":"A.","options":[{"id":"a","label":"A"}],"blocking":false,'"$CHECKED"'}'; }
t 0 "in place: raise a card between two others"  bash -c "node '$AB' raise '$(nb t-inplace-before)' >/dev/null && node '$AB' raise '$IP1' >/dev/null && node '$AB' raise '$(nb t-inplace-after)' >/dev/null"
B0=$(dx t-inplace)
t 0 "in place: re-raise with new title, text, labels, same option ids"  bash -c "node '$AB' raise '$IP2' > '$T/ip-card.json'"
B1=$(dx t-inplace)
ipcheck() { node -e 'const [a,b]=process.argv.slice(1,3).map(JSON.parse);const ok=eval(process.argv[3]);if(!ok){console.error(JSON.stringify({a,b}));process.exit(1)}' "$B0" "$B1" "$1"; }
t 0 "  ...one decision with that id"         ipcheck 'a.n===1&&b.n===1'
t 0 "  ...at the same index"                 ipcheck 'a.i>=0&&b.i===a.i'
t 0 "  ...question, context, what_happens_after written"  ipcheck 'b.d.question==="Ship the reworded in place test card today?"&&b.d.context.startsWith("Reworded context")&&b.d.what_happens_after==="Six ships it today and posts a note."'
t 0 "  ...option labels written, option ids identical"   ipcheck 'JSON.stringify(b.d.options.map(o=>o.label))==="[\"Ship it today\",\"Hold until Monday\"]"&&JSON.stringify(b.d.options.map(o=>o.id))===JSON.stringify(a.d.options.map(o=>o.id))'
t 0 "  ...new title stored, old one replaced"  ipcheck 'a.d.title==="In place card"&&b.d.title==="Reworded in place card"'
t 0 "  ...created_at unchanged (passed created_at ignored)"  ipcheck 'typeof a.d.created_at==="string"&&b.d.created_at===a.d.created_at'
t 0 "  ...updated_at changed, >= created_at, ~now"  ipcheck 'b.d.updated_at!==a.d.updated_at&&Date.parse(b.d.updated_at)>=Date.parse(b.d.created_at)&&Date.now()-Date.parse(b.d.updated_at)<60000'
t 0 "  ...printed card has the new title and text"  node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).card;if(c.title!=="Reworded in place card"||c.question!=="Ship the reworded in place test card today?"||JSON.stringify(c.options)!=="[\"Ship it today\",\"Hold until Monday\"]"||c.decision_id!=="t-inplace")process.exit(1)' "$T/ip-card.json"
t 0 "  ...neighbours keep their places"      test "$(dx t-inplace-before | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).i)') $(dx t-inplace-after | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).i)')" = "$(( $(echo "$B1" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).i)') - 1 )) $(( $(echo "$B1" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).i)') + 1 ))"
t 0 "a new raise still takes a passed created_at"  bash -c "node '$AB' raise '$(nb t-inplace-new | sed 's/}$/,"created_at":"2026-11-01T08:00:00.000Z"}/')' >/dev/null && test \"\$(AB_FILE='$AB_FILE' node -e 'const s=require(\"fs\").readFileSync(process.env.AB_FILE,\"utf8\");const A=\"/* BOARD-JSON-START */\";const d=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf(\"/* BOARD-JSON-END */\"))).decisions.find(x=>x.id===\"t-inplace-new\");console.log(d.created_at+\" \"+d.updated_at)')\" = '2026-11-01T08:00:00.000Z 2026-11-01T08:00:00.000Z'"
# Title on raise: stored trimmed as the first key after id; refusals exit 2 and leave board.ts alone.
TI='{"id":"t-title","title":"  Payroll guarded write merge order  ",'"$CTX"',"question":"Merge the payroll guarded write first?","what_happens_after":"A.","options":[{"id":"a","label":"A"}],"link":"https://github.com/ROWSHR/rows-backend/pull/9"}'
t 0 "raise with a title"                    bash -c "node '$AB' raise '$TI' > '$T/ti-card.json'"
t 0 "  ...title stored trimmed, first key after id"  node -e 'const d=JSON.parse(process.argv[1]).d;if(d.title!=="Payroll guarded write merge order"||Object.keys(d).slice(0,2).join()!=="id,title"||d.link!=="https://github.com/ROWSHR/rows-backend/pull/9")process.exit(1)' "$(dx t-title)"
t 0 "  ...shows in the stored JSON"         grep -qF '"title": "Payroll guarded write merge order"' "$AB_FILE"
t 0 "  ...printed card uses the same title" node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).card;if(c.title!=="Payroll guarded write merge order")process.exit(1)' "$T/ti-card.json"
SUM=$(cksum < "$AB_FILE")
tbad() { echo "$TI" | sed "s|\"title\":\"  Payroll guarded write merge order  \",|$1|;s|\"id\":\"t-title\"|\"id\":\"t-title-bad\"|"; }
t 2 "raise with a missing title refused"    node "$AB" raise "$(tbad '')"
t 0 "  ...error names title and gives an example"  bash -c "node '$AB' raise '$(tbad '')' 2>&1 | grep -qF 'ab: title is required: a short bold topic for the top of the card, for example \"Payroll guarded write merge order\"'"
t 2 "raise with a blank title refused"      node "$AB" raise "$(tbad '"title":"   ",')"
t 2 "raise with a 61-char title refused"    node "$AB" raise "$(tbad '"title":"'"$(printf 'a%.0s' $(seq 61))"'",')"
t 0 "  ...error gives the length"           bash -c "node '$AB' raise '$(tbad '"title":"'"$(printf 'a%.0s' $(seq 61))"'",')' 2>&1 | grep -q '^ab: title is 61 chars; keep it to 60 or fewer'"
t 0 "a 60-char title is fine"               node "$AB" raise "$(echo "$TI" | sed "s|  Payroll guarded write merge order  |Payroll guarded write merge order $(printf 'a%.0s' $(seq 26))|")"
SUM=$(cksum < "$AB_FILE")
t 2 "raise with an id-only title refused"   node "$AB" raise "$(tbad '"title":"ROWS-5054 PR #12",')"
t 2 "raise with a multi-line title refused" node "$AB" raise "$(tbad '"title":"Payroll guarded\\nwrite merge order",')"
t 0 "  ...error says one line"              bash -c "node '$AB' raise '$(tbad '"title":"Payroll guarded\\nwrite merge order",')' 2>&1 | grep -q '^ab: title must be one line'"
t 2 "raise with a non-string title refused" node "$AB" raise "$(tbad '"title":["Payroll guarded write"],')"
t 0 "  ...title refusals leave board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
TC0=$(dget t-title created_at)
t 0 "re-raise changes the title"            node "$AB" raise "$(echo "$TI" | sed 's|  Payroll guarded write merge order  |Payroll write merge order, reworded|')"
t 0 "  ...new title stored, created_at kept" test "$(dget t-title title) $(dget t-title created_at)" = "Payroll write merge order, reworded $TC0"
# backfill-titles: same title rules; sets only open cards without one; card stamps unchanged.
seed "[{\"id\":\"bt-a\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base,\"updated_at\":\"2026-11-10T09:30:00.000Z\"},{\"id\":\"bt-has\",\"title\":\"Kept title here\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base},{\"id\":\"bt-ans\",\"question\":\"Ship it?\",$base,$ans},{\"id\":\"bt-left\",$ok,\"question\":\"Close the Address asterisk ticket?\",$base}]"
SUM=$(cksum < "$AB_FILE"); LG="$T/app/.ab-log.jsonl"; LSUM=$(cksum < "$LG" 2>/dev/null)
t 2 "backfill-titles with an invalid title refused"  bash -c "echo '{\"bt-a\":\"Payroll guarded write\",\"bt-left\":\"ROWS-1\"}' | node '$AB' backfill-titles"
t 0 "  ...error names the id and title"     bash -c "echo '{\"bt-left\":\"ROWS-1\"}' | node '$AB' backfill-titles 2>&1 | grep -qF 'ab: bt-left: title: \"ROWS-1\" is only an id'"
t 2 "backfill-titles with a 61-char title refused"  bash -c "echo '{\"bt-a\":\"$(printf 'a%.0s' $(seq 61))\"}' | node '$AB' backfill-titles"
t 2 "backfill-titles with a non-object refused"  bash -c "echo '[\"bt-a\"]' | node '$AB' backfill-titles"
t 0 "  ...writes nothing (board, log)"      test "$(cksum < "$AB_FILE") $(cksum < "$LG" 2>/dev/null)" = "$SUM $LSUM"
BT0=$(dx bt-a)
t 0 "backfill-titles reports set, unknown, skipped, still missing"  bash -c "echo '{\"bt-a\":\" Address asterisk ticket \",\"bt-nope\":\"Unknown card title\",\"bt-ans\":\"Answered card title\",\"bt-has\":\"New title words\"}' | node '$AB' backfill-titles | node -e 'console.log(JSON.stringify(JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"))))' | grep -qxF '{\"ok\":true,\"wrote\":true,\"set\":[\"bt-a\"],\"unknown\":[\"bt-nope\"],\"skipped_answered\":[\"bt-ans\"],\"skipped_has_title\":[\"bt-has\"],\"still_missing\":[\"bt-left\"]}'"
BT1=$(dx bt-a)
t 0 "  ...title set trimmed, id then title first"  node -e 'const d=JSON.parse(process.argv[1]).d;if(d.title!=="Address asterisk ticket"||Object.keys(d).slice(0,2).join()!=="id,title")process.exit(1)' "$BT1"
t 0 "  ...updated_at and created_at unchanged, nothing else changed"  node -e 'const [a,b]=process.argv.slice(1).map(s=>JSON.parse(s).d);const {title,...r}=b;if(JSON.stringify(r)!==JSON.stringify(a)||b.updated_at!=="2026-11-10T09:30:00.000Z")process.exit(1)' "$BT0" "$BT1"
t 0 "  ...existing title kept"              test "$(dget bt-has title)" = "Kept title here"
t 0 "  ...answered card left without a title"  test "$(dget bt-ans title)" = "absent"
t 0 "  ...logs backfill-titles"             bash -c "tail -1 '$LG' | grep -q '\"op\":\"backfill-titles\",\"count\":1}'"
SUM=$(cksum < "$AB_FILE")
t 0 "backfill-titles with nothing to set writes nothing"  bash -c "echo '{\"bt-has\":\"Other title words\"}' | node '$AB' backfill-titles | grep -q '\"wrote\": false' && test \"\$(cksum < '$AB_FILE')\" = '$SUM'"
# backfill-stamps: a temp tree with its own board.ts and .ab-log.jsonl (two folders above board.ts).
BF="$T/bf/app/src/data/board.ts"; BL="$T/bf/app/.ab-log.jsonl"; mkdir -p "$(dirname "$BF")"; cp "$SRC" "$BF"
c='"created_at":"2026-11-10T09:00:00.000Z"'
AB_FILE="$BF" seed "[{\"id\":\"b-once\",$ok,\"question\":\"Close the Address asterisk ticket?\",\"card_ref\":null,\"what_happens_after\":\"A.\",\"options\":[{\"id\":\"a\",\"label\":\"A\"}],$c},
 {\"id\":\"b-later\",$ok,\"question\":\"Merge the hired application guard?\",\"card_ref\":\"ROWS-4382\",\"what_happens_after\":\"A.\",\"options\":[{\"id\":\"a\",\"label\":\"A\"}],$c,$ans},
 {\"id\":\"b-nocreated\",\"question\":\"Ship the billing banner?\",\"card_ref\":null,\"what_happens_after\":\"A.\",\"options\":[{\"id\":\"a\",\"label\":\"A\"}],\"details\":[\"One\"]},
 {\"id\":\"b-nolog\",\"question\":\"Ship the payroll export?\",\"card_ref\":null,\"what_happens_after\":\"A.\",\"options\":[{\"id\":\"a\",\"label\":\"A\"}]},
 {\"id\":\"b-has\",\"question\":\"Ship the Slack alerts?\",\"card_ref\":null,\"what_happens_after\":\"A.\",\"options\":[{\"id\":\"a\",\"label\":\"A\"}],$c,\"updated_at\":\"2026-11-10T09:30:00.000Z\"},
 {\"id\":\"b-nologc\",\"question\":\"Ship the CRM sync?\",\"card_ref\":null,\"what_happens_after\":\"A.\",\"options\":[{\"id\":\"a\",\"label\":\"A\"}],$c}]"
cat > "$BL" <<'LOG'
{"at":"2026-11-10T09:00:00.300Z","op":"raise","id":"b-once","live":true}
{"at":"2026-11-10T09:00:00.310Z","op":"raise","id":"b-later","live":true}
not json at all
{"at":"2026-11-10T09:10:00.000Z","op":"glance","live":true}
{"at":"2026-11-10T10:00:00.000Z","op":"raise","id":"b-later","live":true}
{"at":"2026-11-11T08:00:00.300Z","op":"raise","id":"b-nocreated","live":true}
{"at":"not a time","op":"raise","id":"b-nolog","live":true}
{"at":"2026-11-10T11:00:00.000Z","op":"answer","id":"b-later","by":"chat","live":true}
{"at":"2026-11-10T12:00:00.000Z","op":"clear","id":"gone-1"}
{"at":"2026-11-12T08:00:00.000Z","op":"raise","id":"b-has","live":true}
LOG
# The board minus created_at/updated_at, to show backfill changes nothing else.
rest() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const b=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */")));console.log(JSON.stringify([b.decisions.map(({created_at,updated_at,...r})=>r),b.glance]))'; }
REST=$(AB_FILE="$BF" rest); SUM=$(cksum < "$BF"); LSUM=$(cksum < "$BL")
want='"stamped":["b-once","b-later","b-nocreated"],"blank":["b-nolog"],"no_history":["b-nolog","b-nologc"],"unchanged":3,"counts":{"stamped":3,"blank":1,"no_history":2,"unchanged":3,"total":6}'
bfrun() { AB_FILE="$BF" node "$AB" backfill-stamps "$@" | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8"))))'; }
t 0 "backfill --dry-run reports what it would stamp"  bash -c "$(declare -f bfrun); AB='$AB' BF='$BF' bfrun --dry-run | grep -qF '{\"ok\":true,\"dry_run\":true,\"wrote\":false,$want}'"
t 0 "  ...and writes nothing (board, log)"  test "$(cksum < "$BF") $(cksum < "$BL")" = "$SUM $LSUM"
t 2 "backfill with an unknown argument refused"  env AB_FILE="$BF" node "$AB" backfill-stamps --force
t 0 "backfill stamps the board"             bash -c "$(declare -f bfrun); AB='$AB' BF='$BF' bfrun | grep -qF '{\"ok\":true,\"dry_run\":false,\"wrote\":true,$want}'"
bget() { AB_FILE="$BF" dget "$1" "$2"; }
t 0 "  ...one raise only: updated_at = created_at"      test "$(bget b-once created_at) $(bget b-once updated_at)" = "2026-11-10T09:00:00.000Z 2026-11-10T09:00:00.000Z"
t 0 "  ...later raise and answer: updated_at = latest"  test "$(bget b-later created_at) $(bget b-later updated_at)" = "2026-11-10T09:00:00.000Z 2026-11-10T11:00:00.000Z"
t 0 "  ...no created_at: first raise fills it"          test "$(bget b-nocreated created_at) $(bget b-nocreated updated_at)" = "2026-11-11T08:00:00.300Z 2026-11-11T08:00:00.300Z"
t 0 "  ...no log: left blank"                           test "$(bget b-nolog created_at) $(bget b-nolog updated_at)" = "absent absent"
t 0 "  ...existing updated_at kept"                     test "$(bget b-has updated_at)" = "2026-11-10T09:30:00.000Z"
t 0 "  ...created_at but no log: no invented updated_at"  test "$(bget b-nologc created_at) $(bget b-nologc updated_at)" = "2026-11-10T09:00:00.000Z absent"
t 0 "  ...every other field and the order unchanged"    test "$(AB_FILE="$BF" rest)" = "$REST"
t 0 "  ...logs backfill-stamps with the count"          bash -c "tail -1 '$BL' | grep -q '\"op\":\"backfill-stamps\",\"count\":3}'"
SUM=$(cksum < "$BF"); LSUM=$(cksum < "$BL")
t 0 "backfill again changes nothing"        bash -c "$(declare -f bfrun); AB='$AB' BF='$BF' bfrun | grep -qF '\"wrote\":false,\"stamped\":[],\"blank\":[\"b-nolog\"]'"
t 0 "  ...and does not write (board, log)"  test "$(cksum < "$BF") $(cksum < "$BL")" = "$SUM $LSUM"
rm "$BL"
t 0 "backfill without a log: all no_history, no write"  bash -c "$(declare -f bfrun); AB='$AB' BF='$BF' bfrun | grep -qF '\"no_history\":[\"b-once\",\"b-later\",\"b-nocreated\",\"b-nolog\",\"b-has\",\"b-nologc\"]'"
t 0 "  ...board unchanged, no log created"  test "$(cksum < "$BF")" = "$SUM" -a ! -e "$BL"
# Priority: raise takes an optional high|medium|low (absent = medium, never written by default); a re-raise without it
# keeps the stored one. ab priority sets only that field on an open card. open/check count open cards per level.
seed "[]"
PR() { echo '{"id":"'"$1"'","title":"Priority card '"$1"'",'"$CTX"',"question":"Select outcome'"${1//-/}"'?","what_happens_after":"A.","options":[{"id":"a","label":"A"}]'"${2:-}"'}'; }
for lv in high low medium; do
  t 0 "priority: raise with $lv"            node "$AB" raise "$(PR t-p-$lv ',"priority":"'$lv'"')"
  t 0 "  ...stored as $lv"                  test "$(dget t-p-$lv priority)" = "$lv"
done
t 0 "priority: printed card carries it"     bash -c "node '$AB' raise '$(PR t-p-high)' | grep -q '\"priority\": \"high\"'"
t 0 "priority: re-raise without it keeps the stored one"  test "$(dget t-p-high priority)" = "high"
t 0 "priority: re-raise with it sets it"    bash -c "node '$AB' raise '$(PR t-p-high ',"priority":"low"')' >/dev/null"
t 0 "  ...now low"                          test "$(dget t-p-high priority)" = "low"
t 0 "priority: raise without it"            bash -c "node '$AB' raise '$(PR t-p-none)' | grep -q '\"priority\": \"medium\"'"
t 0 "  ...stores no priority field"         test "$(dget t-p-none priority)" = "absent"
SUM=$(cksum < "$AB_FILE")
for bad in '"urgent"' '"HIGH"' '" high"' '""' '1' 'null' 'true' '["high"]' '{}'; do
  t 2 "priority: raise with $bad refused"   node "$AB" raise "$(PR t-p-bad ',"priority":'"$bad")"
done
t 0 "  ...error says why"                   bash -c "node '$AB' raise '$(PR t-p-bad ',"priority":"urgent"')' 2>&1 | grep -qx 'ab: priority must be high, medium or low'"
t 2 "  ...also on a re-raise"               node "$AB" raise "$(PR t-p-none ',"priority":"top"')"
t 0 "  ...board.ts unchanged"               test "$(cksum < "$AB_FILE")" = "$SUM"
# ab priority: the board minus the target's priority and the board's own updated_at must not change.
pick() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const b=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */")));for(const d of b.decisions)if(d.id===process.argv[1])delete d.priority;delete b.updated_at;console.log(JSON.stringify(b))' "$1"; }
REST=$(pick t-p-none); U=$(dget t-p-none updated_at)
t 0 "ab priority: prints ok, the level and was"  bash -c "node '$AB' priority t-p-none high | grep -qxF '{\"ok\":true,\"id\":\"t-p-none\",\"priority\":\"high\",\"was\":\"medium\",\"live\":true}'"
t 0 "  ...stored high"                      test "$(dget t-p-none priority)" = "high"
t 0 "  ...nothing else changed (other cards, this card's other fields)"  test "$(pick t-p-none)" = "$REST"
t 0 "  ...card updated_at unchanged"        test "$(dget t-p-none updated_at)" = "$U"
t 0 "  ...logged"                           bash -c "tail -1 '$T/app/.ab-log.jsonl' | grep -q '\"op\":\"priority\",\"id\":\"t-p-none\",\"priority\":\"high\"}'"
t 0 "ab priority: same level is a no-op ok" bash -c "node '$AB' priority t-p-none high | grep -q '\"priority\":\"high\",\"was\":\"high\"'"
t 0 "ab priority: medium stored explicitly" bash -c "node '$AB' priority t-p-none medium >/dev/null && test \"\$(AB_FILE='$AB_FILE' node -e 'const s=require(\"fs\").readFileSync(process.env.AB_FILE,\"utf8\");const A=\"/* BOARD-JSON-START */\";console.log(JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf(\"/* BOARD-JSON-END */\"))).decisions.find(x=>x.id===\"t-p-none\").priority)')\" = medium"
t 0 "  ...re-raise without priority keeps it"  bash -c "node '$AB' raise '$(PR t-p-none)' >/dev/null"
t 0 "  ...still medium"                     test "$(dget t-p-none priority)" = "medium"
node "$AB" answer t-p-medium a --by chat >/dev/null
SUM=$(cksum < "$AB_FILE")
t 2 "ab priority: invalid level"            node "$AB" priority t-p-none urgent
t 0 "  ...usage error"                      bash -c "node '$AB' priority t-p-none urgent 2>&1 | grep -qxF 'ab: usage: ab priority <id> <high|medium|low>'"
t 2 "ab priority: missing level"            node "$AB" priority t-p-none
t 2 "ab priority: missing id and level"     node "$AB" priority
t 2 "ab priority: extra argument"           node "$AB" priority t-p-none high low
t 5 "ab priority: unknown id"               node "$AB" priority t-p-never high
t 0 "  ...says so"                          bash -c "node '$AB' priority t-p-never high 2>&1 | grep -qxF 'ab: no decision t-p-never on the board'"
t 4 "ab priority: answered id"              node "$AB" priority t-p-medium high
t 0 "  ...says so"                          bash -c "node '$AB' priority t-p-medium high 2>&1 | grep -qxF 'ab: t-p-medium is already answered'"
t 0 "ab priority refusals leave board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
# open/check: open cards only (t-p-medium is answered), a missing priority counts as medium.
seed "[{\"id\":\"o-none\",$ok,\"question\":\"Ship the payroll export?\",$base},{\"id\":\"o-high\",$ok,\"question\":\"Ship the CRM sync?\",$base,\"priority\":\"high\"},{\"id\":\"o-low\",$ok,\"question\":\"Ship the billing banner?\",$base,\"priority\":\"low\"},{\"id\":\"o-low2\",$ok,\"question\":\"Ship the Slack alerts?\",$base,\"priority\":\"low\"},{\"id\":\"o-ans\",$ok,\"question\":\"Ship the audit log?\",$base,\"priority\":\"high\",$ans}]"
popen() { node "$AB" "$1" | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(JSON.stringify([r.priority_open,r.open_priority]))'; }
WANT='[{"high":1,"medium":1,"low":2},[{"id":"o-none","priority":"medium","blocking":null,"blocks":null},{"id":"o-high","priority":"high","blocking":null,"blocks":null},{"id":"o-low","priority":"low","blocking":null,"blocks":null},{"id":"o-low2","priority":"low","blocking":null,"blocks":null}]]'
t 0 "open: priority_open and open_priority"   test "$(popen open)" = "$WANT"
t 0 "check: priority_open and open_priority"  test "$(popen check)" = "$WANT"
C2="$T/c2/app/src/data/board.ts"; mkdir -p "$(dirname "$C2")"; cp "$AB_FILE" "$C2"; tail -c 300 "$AB_FILE" >> "$C2"
t 0 "corrupt board: priority_open and open_priority are null"  bash -c "AB_FILE='$C2' node '$AB' open | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));if(r.counts!==null||r.priority_open!==null||r.open_priority!==null)process.exit(1)'"
# Blocking: raise requires a boolean blocking; true forces high (a passed medium or low is refused, a re-raise upgrades).
# ab priority keeps a blocking card high. check and lint flag an open blocking card that is not high; no blocking = unknown.
seed "[]"
BL=',"blocks":"PR #1461 hired application guard merge"'
BK() { echo '{"id":"'"$1"'","title":"Blocking card '"$1"'",'"$CHECKED"',"context":"Blocking test card standing in for a merge that waits on a call from Ethan.","question":"Merge outcome'"${1//-/}"'?","what_happens_after":"A.","options":[{"id":"a","label":"A"}]'"${2:-}"'}'; }
cp "$AB_FILE" "$T/bk.before"
t 2 "blocking: raise without it refused"      node "$AB" raise "$(BK t-b-none)"
t 0 "  ...error says what blocking means"     bash -c "node '$AB' raise '$(BK t-b-none)' 2>&1 | grep -qxF 'ab: blocking is required: true only if a named open PR, merge or task cannot move until this is answered, and then blocks names it; else false'"
for bad in 'null' '"true"' '1' '"yes"' '[]'; do
  t 2 "blocking: $bad refused"                node "$AB" raise "$(BK t-b-bad ',"blocking":'"$bad")"
done
t 2 "blocking:true with priority medium refused"  node "$AB" raise "$(BK t-b-med ',"blocking":true,"priority":"medium"'"$BL")"
t 2 "blocking:true with priority low refused"     node "$AB" raise "$(BK t-b-low ',"blocking":true,"priority":"low"'"$BL")"
t 0 "  ...error says blocking cards are high"     bash -c "node '$AB' raise '$(BK t-b-low ',"blocking":true,"priority":"low"'"$BL")' 2>&1 | grep -q '^ab: blocking cards are always high priority'"
t 0 "  ...blocking refusals leave board.ts byte-identical"  cmp -s "$AB_FILE" "$T/bk.before"
t 0 "blocking:true without priority raised"   bash -c "node '$AB' raise '$(BK t-b-real ',"blocking":true'"$BL")' > '$T/bk-card.json'"
t 0 "  ...stored high (was medium before blocking existed)"  [ "$(dget t-b-real priority) $(dget t-b-real blocking)" = "high true" ]
t 0 "  ...printed card says high and blocking"  node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).card;if(c.priority!=="high"||c.blocking!==true)process.exit(1)' "$T/bk-card.json"
t 0 "blocking:true with priority high raised" node "$AB" raise "$(BK t-b-high ',"blocking":true,"priority":"high"'"$BL")"
t 0 "  ...stored high"                        [ "$(dget t-b-high priority)" = high ]
t 0 "blocking:false without priority raised"  bash -c "node '$AB' raise '$(BK t-b-free ',"blocking":false')' | grep -q '\"blocking\": false'"
t 0 "  ...no priority stored, blocking false" [ "$(dget t-b-free priority) $(dget t-b-free blocking)" = "absent false" ]
t 0 "re-raise blocking:true of a medium card" bash -c "node '$AB' raise '$(BK t-b-free ',"blocking":false,"priority":"medium"')' >/dev/null && node '$AB' raise '$(BK t-b-free ',"blocking":true'"$BL")' >/dev/null"
t 0 "  ...upgraded to high"                   [ "$(dget t-b-free priority) $(dget t-b-free blocking)" = "high true" ]
t 0 "re-raise blocking:false without priority" node "$AB" raise "$(BK t-b-high ',"blocking":false')"
t 0 "  ...keeps the stored high"              [ "$(dget t-b-high priority) $(dget t-b-high blocking)" = "high false" ]
cp "$AB_FILE" "$T/bk.before"
t 2 "ab priority low on a blocking card refused"     node "$AB" priority t-b-real low
t 2 "ab priority medium on a blocking card refused"  node "$AB" priority t-b-real medium
t 0 "  ...says blocking cards stay high"      bash -c "node '$AB' priority t-b-real low 2>&1 | grep -qxF 'ab: t-b-real is a blocking card; blocking cards stay high'"
t 0 "  ...board.ts byte-identical"            cmp -s "$AB_FILE" "$T/bk.before"
t 0 "ab priority high on a blocking card is fine"    node "$AB" priority t-b-real high
t 0 "ab priority low on a card no longer blocking"   node "$AB" priority t-b-high low
KQ="$tt,$ok,\"question\":\"Close the Address asterisk ticket?\",$base"
KS="{\"id\":\"k-old\",$KQ},{\"id\":\"k-ok\",$KQ,\"blocking\":true,\"priority\":\"high\"$BL},{\"id\":\"k-free\",$KQ,\"blocking\":false,\"priority\":\"low\"},{\"id\":\"k-ans\",$KQ,\"blocking\":true,\"priority\":\"low\",$ans}"
seed "[$KS]"
t 0 "check: old card without blocking passes" node "$AB" check
t 0 "lint: old card without blocking passes"  node "$AB" lint
t 0 "open lists blocking per open card (null when unknown)"  [ "$(node "$AB" open | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8")).open_priority))')" = '[{"id":"k-old","priority":"medium","blocking":null,"blocks":null},{"id":"k-ok","priority":"high","blocking":true,"blocks":"PR #1461 hired application guard merge"},{"id":"k-free","priority":"low","blocking":false,"blocks":null}]' ]
seed "[$KS,{\"id\":\"k-bad\",$KQ,\"blocking\":true,\"priority\":\"medium\"$BL},{\"id\":\"k-nopri\",$KQ,\"blocking\":true$BL}]"
t 1 "check: hand-edited blocking card at medium flagged"  node "$AB" check
t 0 "  ...problems name both cards"           bash -c "node '$AB' check | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));if(JSON.stringify(r.problems)!==JSON.stringify([\"blocking is true but priority is medium; blocking cards must be high (fix with ab priority k-bad high)\",\"blocking is true but priority is medium; blocking cards must be high (fix with ab priority k-nopri high)\"]))process.exit(1)'"
t 1 "lint: hand-edited blocking card at medium flagged"   node "$AB" lint
t 0 "  ...k-bad and k-nopri fail, old, high, free and answered do not"  [ "$(node "$AB" lint | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).failing.map(x=>x.id).join())')" = "k-bad,k-nopri" ]
# Blocks: a blocking card names the in-flight work it holds up. raise requires it with blocking:true (1 to 200 chars after
# trim) and refuses it with blocking:false; a re-raise with blocking:false drops it. check and lint flag a blocking card
# without it. check also flags more than AB_MAX_HIGH (default 10) open high cards.
seed "[]"
cp "$AB_FILE" "$T/bs.before"
t 2 "blocks: blocking:true without blocks refused"   node "$AB" raise "$(BK t-s-none ',"blocking":true')"
t 0 "  ...error names the definition in one line"    bash -c "node '$AB' raise '$(BK t-s-none ',"blocking":true')' 2>&1 | grep -qxF 'ab: blocking:true needs \"blocks\" (1 to 200 chars) naming the work it blocks: a card is blocking only when a named piece of in-flight work (a specific open PR, merge or task being actively driven) cannot move until Ethan answers'"
for bad in '""' '"   "' '1461' '"'"$(printf 'x%.0s' $(seq 201))"'"'; do
  t 2 "blocks: ${bad:0:12} refused"                  node "$AB" raise "$(BK t-s-bad ',"blocking":true,"blocks":'"$bad")"
  t 0 "  ...says blocks needs 1 to 200 chars"        bash -c "node '$AB' raise '$(BK t-s-bad ',"blocking":true,"blocks":'"$bad")' 2>&1 | grep -q '^ab: blocking:true needs \"blocks\" (1 to 200 chars)'"
done
t 2 "blocks with blocking:false refused"             node "$AB" raise "$(BK t-s-free ',"blocking":false'"$BL")"
t 0 "  ...error says blocks is only for blocking cards"  bash -c "node '$AB' raise '$(BK t-s-free ',"blocking":false'"$BL")' 2>&1 | grep -q '^ab: blocks is only for blocking:true cards: a card is blocking only when'"
t 0 "  ...blocks refusals leave board.ts byte-identical"  cmp -s "$AB_FILE" "$T/bs.before"
t 0 "blocks: 200 chars with padding raised"          node "$AB" raise "$(BK t-s-max ',"blocking":true,"blocks":"  '"$(printf 'y%.0s' $(seq 200))"'  "')"
t 0 "  ...stored trimmed"                            [ "$(dget t-s-max blocks)" = "$(printf 'y%.0s' $(seq 200))" ]
t 0 "blocks: valid blocking raise"                   bash -c "node '$AB' raise '$(BK t-s-ok ',"blocking":true,"blocks":" PR #1461 hired application guard merge "')' > '$T/bs-card.json'"
t 0 "  ...stored on the card"                        [ "$(dget t-s-ok blocks)" = "PR #1461 hired application guard merge" ]
t 0 "  ...printed on the card"                       node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).card;if(c.blocks!=="PR #1461 hired application guard merge")process.exit(1)' "$T/bs-card.json"
t 0 "  ...listed in open"                            [ "$(node "$AB" open | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).open_priority.find(x=>x.id==="t-s-ok").blocks)')" = "PR #1461 hired application guard merge" ]
t 0 "blocking:false raise prints blocks null"        bash -c "node '$AB' raise '$(BK t-s-plain ',"blocking":false')' | grep -q '\"blocks\": null'"
t 0 "re-raise blocking:false drops blocks"           node "$AB" raise "$(BK t-s-ok ',"blocking":false')"
t 0 "  ...blocks gone, blocking false"               [ "$(dget t-s-ok blocks) $(dget t-s-ok blocking)" = "absent false" ]
t 0 "  ...open shows blocks null"                    [ "$(node "$AB" open | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).open_priority.find(x=>x.id==="t-s-ok").blocks)')" = "null" ]
seed "[$KS,{\"id\":\"k-noblk\",$KQ,\"blocking\":true,\"priority\":\"high\"},{\"id\":\"k-blank\",$KQ,\"blocking\":true,\"priority\":\"high\",\"blocks\":\"  \"}]"
t 1 "check: hand-edited blocking card without blocks flagged"  node "$AB" check
t 0 "  ...problems name both cards"                  bash -c "node '$AB' check | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));if(JSON.stringify(r.problems)!==JSON.stringify([\"blocking is true but blocks is empty: name the in-flight work it holds up, or raise k-noblk again with blocking:false\",\"blocking is true but blocks is empty: name the in-flight work it holds up, or raise k-blank again with blocking:false\"]))process.exit(1)'"
t 1 "lint: hand-edited blocking card without blocks flagged"   node "$AB" lint
t 0 "  ...only k-noblk and k-blank fail"             [ "$(node "$AB" lint | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).failing.map(x=>x.id).join())')" = "k-noblk,k-blank" ]
hs() { local n=$1 out="" i; for i in $(seq "$n"); do out="$out{\"id\":\"h-$i\",$KQ,\"priority\":\"high\"},"; done; echo "[$out{\"id\":\"h-low\",$KQ,\"priority\":\"low\"},{\"id\":\"h-ans\",$KQ,\"priority\":\"high\",$ans}]"; }
seed "$(hs 10)"
t 0 "check: 10 open high cards pass"                 node "$AB" check
seed "$(hs 11)"
t 1 "check: 11 open high cards flagged"              node "$AB" check
t 0 "  ...says so"                                   bash -c "node '$AB' check | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));if(JSON.stringify(r.problems)!==JSON.stringify([\"11 open cards are high (limit 10): a flood of high cards hides the real blockers\"]))process.exit(1)'"
t 0 "  ...lint does not count high cards"            node "$AB" lint
t 0 "AB_MAX_HIGH=20 lets 11 pass"                    env AB_MAX_HIGH=20 node "$AB" check
t 1 "AB_MAX_HIGH=5 flags 11"                         env AB_MAX_HIGH=5 node "$AB" check
for bad in 0 -3 1.5 ten ""; do
  t 2 "AB_MAX_HIGH='$bad' refused"                   env AB_MAX_HIGH="$bad" node "$AB" check
done
# Clear keeps the removed card in the tombstone; ab restore puts it back at the end and lets raise use the id again.
TB="$T/app/.ab-cleared.jsonl"
seed "[{\"id\":\"r-first\",$ok,\"question\":\"Ship the payroll export?\",$base},{\"id\":\"r-gone\",$ok,\"question\":\"Ship the CRM sync?\",$base,\"priority\":\"high\",\"details\":[\"One\"],\"updated_at\":\"2026-11-10T09:30:00.000Z\"},{\"id\":\"r-last\",$ok,\"question\":\"Ship the billing banner?\",$base}]"
DGONE=$(dx r-gone | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8")).d))')
others() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";console.log(JSON.stringify(JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */"))).decisions.filter(d=>d.id!=="r-gone")))'; }
OTHERS=$(others)
t 0 "clear prints the same output as before"  bash -c "node '$AB' clear r-gone --reason 'not relevant' | grep -qxF '{\"ok\":true,\"status\":\"cleared\",\"id\":\"r-gone\"}'"
t 0 "  ...card gone from the board"          test "$(dget r-gone id)" = "MISSING"
t 0 "  ...other cards unchanged"             test "$(others)" = "$OTHERS"
tlast() { tail -1 "$TB" | node -e 'const t=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(JSON.stringify(eval(process.argv[1])))' "$1"; }
t 0 "  ...tombstone keeps the card as it was"  test "$(tlast t.card)" = "$DGONE"
t 0 "  ...tombstone reason is exactly 'not relevant'"  test "$(tlast t.reason)" = '"not relevant"'
t 0 "  ...tombstone keys id, reason, at, card"  test "$(tlast 'Object.keys(t)')" = '["id","reason","at","card"]'
t 4 "raise of the cleared id refused before restore"  node "$AB" raise "$(PR r-gone)"
t 5 "restore unknown id"                     node "$AB" restore r-never
t 0 "  ...says so"                           bash -c "node '$AB' restore r-never 2>&1 | grep -qxF 'ab: nothing to restore for r-never'"
t 2 "restore without an id"                  node "$AB" restore
t 0 "restore prints ok"                      bash -c "node '$AB' restore r-gone | grep -qxF '{\"ok\":true,\"status\":\"restored\",\"id\":\"r-gone\"}'"
t 0 "  ...card back at the end, identical"   test "$(dx r-gone)" = "{\"n\":1,\"i\":2,\"d\":$DGONE}"
t 0 "  ...other cards unchanged"             test "$(others)" = "$OTHERS"
t 0 "  ...restore marker appended"           test "$(tlast '[t.id,t.restored,Object.keys(t)]')" = '["r-gone",true,["id","restored","at"]]'
t 0 "  ...logged"                            bash -c "tail -1 '$T/app/.ab-log.jsonl' | grep -q '\"op\":\"restore\",\"id\":\"r-gone\"}'"
t 4 "restore twice refused (already on the board)"  node "$AB" restore r-gone
t 0 "  ...says so"                           bash -c "node '$AB' restore r-gone 2>&1 | grep -qxF 'ab: r-gone is already on the board'"
t 0 "raise of the restored id allowed"       bash -c "node '$AB' raise '$(PR r-gone)' >/dev/null"
node "$AB" clear r-gone --reason "test" >/dev/null; node "$AB" restore r-gone >/dev/null
t 0 "clear then restore again works (latest snapshot)"  test "$(dget r-gone question)" = "Select outcomergone?"
node "$AB" answer r-last a --by chat >/dev/null; node "$AB" clear r-last --reason "done" >/dev/null
t 0 "restore of an answered card drops the answer"  bash -c "node '$AB' restore r-last >/dev/null && test \"\$(AB_FILE='$AB_FILE' node -e 'const s=require(\"fs\").readFileSync(process.env.AB_FILE,\"utf8\");const A=\"/* BOARD-JSON-START */\";const d=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf(\"/* BOARD-JSON-END */\"))).decisions.find(x=>x.id===\"r-last\");console.log(\"answer\" in d)')\" = false"
echo '{"id":"r-old","reason":"old style","at":"2026-11-01T00:00:00.000Z"}' >> "$TB"
SUM=$(cksum < "$AB_FILE")
t 4 "restore of an old tombstone without a card refused"  node "$AB" restore r-old
t 0 "  ...says so"                           bash -c "node '$AB' restore r-old 2>&1 | grep -qxF 'ab: r-old was cleared without a saved card; it cannot be restored'"
t 4 "raise of an old-style tombstoned id still refused"  node "$AB" raise "$(PR r-old)"
t 0 "  ...board.ts unchanged"                test "$(cksum < "$AB_FILE")" = "$SUM"
# payroll-refresh: rewrites the milestones in the temp payroll.ts (AB_PAYROLL_FILE), never the real one.
pget() { node -e 'const s=require("fs").readFileSync(process.env.AB_PAYROLL_FILE,"utf8");const A="/* PAYROLL-JSON-START */";const p=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* PAYROLL-JSON-END */")));console.log(JSON.stringify(eval(process.argv[1])))' "$1"; }
PSEED=$(pget '({updated_at:p.updated_at,milestones:p.milestones.map(({id,done,in_progress,left,total})=>({id,done,in_progress,left,total}))})')
PORIG=$(cksum < "$AB_PAYROLL_FILE")
cp "$AB_PAYROLL_FILE" "$T/payroll.seed"
# Expected output from the file itself, so a live payroll-refresh does not break the test.
PWANT=$(pget '({ok:true,milestones:p.milestones.length,totals:Object.fromEntries(["done","in_progress","left","total"].map(k=>[k,p.milestones.reduce((n,m)=>n+m[k],0)])),updated_at:p.updated_at})')
t 0 "payroll-refresh seed counts"        bash -c "node '$AB' payroll-refresh '$PSEED' | grep -qxF '$PWANT'"
t 0 "  ...round-trips payroll.ts byte for byte"  test "$(cksum < "$AB_PAYROLL_FILE")" = "$PORIG"
t 0 "payroll-refresh JSON on stdin with -"       bash -c "echo '$PSEED' | node '$AB' payroll-refresh - | grep -q '\"milestones\":12'"
t 0 "payroll-refresh JSON on stdin, no arg"      bash -c "echo '$PSEED' | node '$AB' payroll-refresh | grep -q '\"milestones\":12'"
M2_URL=$(pget 'p.milestones.find(m=>m.id==="ROWS-5296").url')
M1_URL=$(pget 'p.milestones.find(m=>m.id==="ROWS-5231").url')
t 0 "payroll-refresh valid update"       node "$AB" payroll-refresh '{"updated_at":"2026-11-24T14:00:00-05:00","milestones":[{"id":"ROWS-5296","done":16,"in_progress":1,"left":1,"total":17},{"id":"ROWS-5231","done":18,"in_progress":0,"left":0,"total":18},{"id":"ROWS-9001","key":"M13","title":"Year end","done":0,"in_progress":0,"left":4,"total":4}]}'
t 0 "  ...rows in input order, known titles and URLs kept, new URL defaulted"  test "$(pget 'p.milestones.map(m=>[m.key,m.id,m.title,m.url,m.done,m.left])')" = '[["M2","ROWS-5296","Landing page",'"$M2_URL"',16,1],["M1","ROWS-5231","NCS connection and links",'"$M1_URL"',18,0],["M13","ROWS-9001","Year end","https://linear.app/rows/issue/ROWS-9001",0,4]]'
t 0 "  ...updated_at stored as UTC, parent kept"  test "$(pget '[p.updated_at,p.parent.id]')" = '["2026-11-24T19:00:00.000Z","ROWS-2628"]'
t 0 "  ...updated_at defaults to now"     bash -c "node '$AB' payroll-refresh '{\"milestones\":[{\"id\":\"ROWS-5231\",\"done\":1,\"in_progress\":0,\"left\":0,\"total\":1}]}' | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));if(Math.abs(Date.parse(r.updated_at)-Date.now())>60000)process.exit(1)'"
cp "$T/payroll.seed" "$AB_PAYROLL_FILE"
PSUM=$(cksum < "$AB_PAYROLL_FILE")
pr() { node "$AB" payroll-refresh "$1"; }
perr() { node "$AB" payroll-refresh "$1" 2>&1 | grep -qF "$2"; }
M='"id":"ROWS-5231"'
t 2 "payroll bad sums refused"           pr '{"milestones":[{'"$M"',"done":17,"in_progress":0,"left":1,"total":19}]}'
t 0 "  ...says why"                      perr '{"milestones":[{'"$M"',"done":17,"in_progress":0,"left":1,"total":19}]}' 'ab: payroll-refresh: milestones[0] (ROWS-5231): done + left (17 + 1 = 18) must equal total (19)'
t 2 "payroll in_progress > left refused" pr '{"milestones":[{'"$M"',"done":10,"in_progress":3,"left":2,"total":12}]}'
t 0 "  ...says why"                      perr '{"milestones":[{'"$M"',"done":10,"in_progress":3,"left":2,"total":12}]}' 'ab: payroll-refresh: milestones[0] (ROWS-5231): in_progress (3) must not exceed left (2)'
t 2 "payroll duplicate id refused"       pr '{"milestones":[{'"$M"',"done":1,"in_progress":0,"left":0,"total":1},{'"$M"',"done":1,"in_progress":0,"left":0,"total":1}]}'
t 0 "  ...says why"                      perr '{"milestones":[{'"$M"',"done":1,"in_progress":0,"left":0,"total":1},{'"$M"',"done":1,"in_progress":0,"left":0,"total":1}]}' 'ab: payroll-refresh: milestones[1] (ROWS-5231) is a duplicate id'
t 2 "payroll bad JSON refused"           pr '{"milestones":['
t 0 "  ...says why"                      perr '{"milestones":[' 'ab: payroll-refresh: input is not valid JSON'
t 2 "payroll empty milestones refused"   pr '{"milestones":[]}'
t 2 "payroll bad id refused"             pr '{"milestones":[{"id":"rows-5231","done":1,"in_progress":0,"left":0,"total":1}]}'
t 2 "payroll negative count refused"     pr '{"milestones":[{'"$M"',"done":-1,"in_progress":0,"left":2,"total":1}]}'
t 2 "payroll fractional count refused"   pr '{"milestones":[{'"$M"',"done":0.5,"in_progress":0,"left":0.5,"total":1}]}'
t 2 "payroll string count refused"       pr '{"milestones":[{'"$M"',"done":"1","in_progress":0,"left":0,"total":1}]}'
t 2 "payroll missing count refused"      pr '{"milestones":[{'"$M"',"done":1,"left":0,"total":1}]}'
t 2 "payroll unknown key refused"        pr '{"milestones":[{'"$M"',"done":1,"in_progress":0,"left":0,"total":1,"canceled":2}]}'
t 2 "payroll new id without title refused"  pr '{"milestones":[{"id":"ROWS-9002","done":1,"in_progress":0,"left":0,"total":1}]}'
t 2 "payroll bad updated_at refused"     pr '{"updated_at":"yesterday","milestones":[{'"$M"',"done":1,"in_progress":0,"left":0,"total":1}]}'
t 2 "payroll extra argument refused"     node "$AB" payroll-refresh "$PSEED" extra
t 0 "payroll refusals leave payroll.ts unchanged"  test "$(cksum < "$AB_PAYROLL_FILE")" = "$PSUM"
t 0 "  ...and leave no temp or lock files"  test -z "$(ls "$T/app/src/data" | grep -v '^board.ts$' | grep -v '^payroll.ts$')"
echo 'export const payroll = {};' > "$AB_PAYROLL_FILE"
t 2 "payroll file without markers refused"  pr "$PSEED"
cp "$T/payroll.seed" "$AB_PAYROLL_FILE"
t 0 "check still passes after payroll-refresh"  node "$AB" check
# payroll-testable: rewrites "Testable in the UI" in a temp payroll-testable.ts (AB_TESTABLE_FILE), never the real one.
cp "$(dirname "$0")/../app/src/data/payroll-testable.ts" "$T/app/src/data/payroll-testable.ts"
export AB_TESTABLE_FILE="$T/app/src/data/payroll-testable.ts"
node "$AB" payroll-testable '{"items":[]}' >/dev/null  # start the temp copy empty, whatever the live list holds
cp "$AB_TESTABLE_FILE" "$T/testable.empty"
tget() { node -e 'const s=require("fs").readFileSync(process.env.AB_TESTABLE_FILE,"utf8");const A="/* TESTABLE-JSON-START */";const t=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* TESTABLE-JSON-END */")));console.log(JSON.stringify(eval(process.argv[1])))' "$1"; }
tt() { node "$AB" payroll-testable "$1"; }
terr() { node "$AB" payroll-testable "$1" 2>&1 | grep -qF "$2"; }
TI1='{"title":"Payroll documents modal","where":"/payroll/123/documents","how_to_test":"Open a payroll and click Documents.","milestone":"ROWS-5684","ticket":"ROWS-6001","pr_url":"https://github.com/ROWSHR/rows-frontend/pull/1","added_at":"2026-11-20T15:00:00Z"}'
TI2='{"title":"Landing page totals","where":"https://payroll-dev.rowstest.com/payroll","how_to_test":"Check the totals card.","milestone":"ROWS-5296","ticket":"ROWS-6002","pr_url":"https://github.com/ROWSHR/rows-frontend/pull/2"}'
t 0 "payroll-testable replace"            bash -c "node '$AB' payroll-testable '{\"updated_at\":\"2026-11-24T10:00:00-05:00\",\"items\":[$TI1]}' | grep -qxF '{\"ok\":true,\"mode\":\"replace\",\"items\":1,\"added\":1,\"updated\":0,\"removed\":0,\"updated_at\":\"2026-11-24T15:00:00.000Z\"}'"
t 0 "  ...file has the item, added_at kept as given"  test "$(tget 't.items.map(x=>x.ticket+" "+x.added_at)')" = '["ROWS-6001 2026-11-20T15:00:00.000Z"]'
t 0 "payroll-testable upsert add (stdin, -)"  bash -c "echo '{\"upsert\":[$TI2]}' | node '$AB' payroll-testable - | grep -q '\"mode\":\"upsert\",\"items\":2,\"added\":1,\"updated\":0,\"removed\":0'"
t 0 "  ...new item added at the end, added_at now"  node -e 'const t=JSON.parse(process.argv[1]);if(t.length!==2||t[1].ticket!=="ROWS-6002"||Math.abs(Date.parse(t[1].added_at)-Date.now())>60000)process.exit(1)' "$(tget 't.items')"
TTESTABLE_AT=$(tget 't.items[1].testable_at')
t 0 "  ...new item's testable_at defaults to now"  node -e 'if (!(Math.abs(Date.parse(JSON.parse(process.argv[1]))-Date.now())<=60000))process.exit(1)' "$TTESTABLE_AT"
t 0 "payroll-testable upsert without testable_at"  tt '{"upsert":['"$TI2"']}'
t 0 "  ...keeps the stored testable_at"  test "$(tget 't.items[1].testable_at')" = "$TTESTABLE_AT"
TI2_STAMPED=$(echo "$TI2" | sed 's/}$/,"testable_at":"2026-11-21T07:00:00-05:00"}/')
t 0 "payroll-testable upsert with a different testable_at"  tt '{"upsert":['"$TI2_STAMPED"']}'
t 0 "  ...keeps the stored testable_at"  test "$(tget 't.items[1].testable_at')" = "$TTESTABLE_AT"
UPD='{"title":"Payroll documents modal, v2","where":"/payroll/9/documents","how_to_test":"Upload a file.","milestone":"ROWS-5684","ticket":"ROWS-6001","pr_url":"https://github.com/ROWSHR/rows-frontend/pull/3"}'
t 0 "payroll-testable upsert update (stdin, no arg)"  bash -c "echo '{\"upsert\":[$UPD]}' | node '$AB' payroll-testable | grep -q '\"items\":2,\"added\":0,\"updated\":1,\"removed\":0'"
t 0 "  ...fields replaced in place, stored added_at kept"  test "$(tget 't.items.map(x=>[x.ticket,x.title,x.where,x.pr_url,x.added_at].join("|"))')" = "$(tget '["ROWS-6001|Payroll documents modal, v2|/payroll/9/documents|https://github.com/ROWSHR/rows-frontend/pull/3|2026-11-20T15:00:00.000Z",t.items[1].ticket+"|"+t.items[1].title+"|"+t.items[1].where+"|"+t.items[1].pr_url+"|"+t.items[1].added_at]')"
t 0 "payroll-testable upsert with a given added_at sets it"  tt '{"upsert":['"$(echo "$UPD" | sed 's/}$/,"added_at":"2026-11-21T12:00:00.000Z"}/')"']}'
t 0 "  ...stored"                          test "$(tget 't.items[0].added_at')" = '"2026-11-21T12:00:00.000Z"'
t 0 "payroll-testable remove"              bash -c "node '$AB' payroll-testable '{\"upsert\":[],\"remove\":[\"ROWS-6002\"]}' | grep -q '\"items\":1,\"added\":0,\"updated\":0,\"removed\":1'"
t 0 "  ...ticket dropped"                  test "$(tget 't.items.map(x=>x.ticket)')" = '["ROWS-6001"]'
t 0 "replace keeps a known ticket's added_at, counts removed"  bash -c "node '$AB' payroll-testable '{\"items\":[$TI2]}' | grep -q '\"items\":1,\"added\":1,\"updated\":0,\"removed\":1'"
t 0 "payroll-testable updated_at defaults to now"  bash -c "node '$AB' payroll-testable '{\"items\":[]}' | node -e 'const r=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\"));if(Math.abs(Date.parse(r.updated_at)-Date.now())>60000)process.exit(1)'"
t 0 "payroll-testable upsert new ticket with a given testable_at"  tt '{"upsert":['"$TI2_STAMPED"']}'
t 0 "  ...stores the given testable_at in UTC"  test "$(tget 't.items[0].testable_at')" = '"2026-11-21T12:00:00.000Z"'
t 0 "payroll-testable replace with a different testable_at"  tt '{"items":['"$(echo "$TI2_STAMPED" | sed 's/2026-11-21/2026-11-22/')"']}'
t 0 "  ...keeps the known ticket's testable_at"  test "$(tget 't.items[0].testable_at')" = '"2026-11-21T12:00:00.000Z"'
TFIX='{"updated_at":"2026-11-24T15:00:00Z","items":['"$TI1"']}'
tt "$TFIX" > /dev/null
TSUM=$(cksum < "$AB_TESTABLE_FILE")
T1=$(echo "$TI1" | sed 's/,"added_at":"[^"]*"//')
tbad() { echo "$T1" | sed "$1"; }
t 2 "payroll-testable items and upsert refused"   tt '{"items":[],"upsert":[]}'
t 0 "  ...says why"                        terr '{"items":[],"upsert":[]}' 'ab: payroll-testable: give items (full replace) or upsert (merge by ticket), not both'
t 2 "payroll-testable neither mode refused"       tt '{"updated_at":"2026-11-24T15:00:00Z"}'
t 2 "payroll-testable remove with items refused"  tt '{"items":[],"remove":["ROWS-6001"]}'
t 0 "  ...says why"                        terr '{"items":[],"remove":["ROWS-6001"]}' 'ab: payroll-testable: remove is only allowed with upsert'
t 2 "payroll-testable remove of unknown ticket refused"  tt '{"upsert":[],"remove":["ROWS-9"]}'
t 0 "  ...says why"                        terr '{"upsert":[],"remove":["ROWS-9"]}' 'ab: payroll-testable: remove: ROWS-9 is not in the list'
t 2 "payroll-testable bad ticket refused"  tt '{"items":['"$(tbad 's/"ROWS-6001"/"rows-6001"/')"']}'
t 0 "  ...says why"                        terr '{"items":['"$(tbad 's/"ROWS-6001"/"6001"/')"']}' 'ab: payroll-testable: items[0].ticket must look like ROWS-1234'
t 2 "payroll-testable bad milestone refused"  tt '{"items":['"$(tbad 's/"ROWS-5684"/"M8"/')"']}'
t 2 "payroll-testable bad pr_url refused"  tt '{"items":['"$(tbad 's|https://github.com/ROWSHR/rows-frontend/pull/1|http://github.com/x/y/pull/1|')"']}'
t 0 "  ...says why"                        terr '{"items":['"$(tbad 's|https://github.com/|https://gitlab.com/|')"']}' 'ab: payroll-testable: items[0] (ROWS-6001).pr_url must start with https://github.com/'
t 2 "payroll-testable unknown top key refused"   tt '{"items":[],"replace":true}'
t 0 "  ...says why"                        terr '{"items":[],"replace":true}' 'ab: payroll-testable: unknown key replace'
t 2 "payroll-testable unknown item key refused"  tt '{"items":['"$(tbad 's/}$/,"status":"Done"}/')"']}'
t 0 "  ...says why"                        terr '{"items":['"$(tbad 's/}$/,"status":"Done"}/')"']}' 'ab: payroll-testable: items[0] has unknown key status'
t 2 "payroll-testable duplicate ticket refused"  tt '{"upsert":['"$T1,$T1"']}'
t 0 "  ...says why"                        terr '{"upsert":['"$T1,$T1"']}' 'ab: payroll-testable: upsert[1] (ROWS-6001) is a duplicate ticket'
t 2 "payroll-testable duplicate remove refused"  tt '{"upsert":[],"remove":["ROWS-6001","ROWS-6001"]}'
t 2 "payroll-testable ticket in upsert and remove refused"  tt '{"upsert":['"$T1"'],"remove":["ROWS-6001"]}'
t 2 "payroll-testable bad JSON refused"    tt '{"items":['
t 0 "  ...says why"                        terr '{"items":[' 'ab: payroll-testable: input is not valid JSON'
t 2 "payroll-testable blank title refused" tt '{"items":['"$(tbad 's/"Payroll documents modal"/"  "/')"']}'
t 2 "payroll-testable where off payroll-dev refused"  tt '{"items":['"$(tbad 's|"/payroll/123/documents"|"https://example.com/payroll"|')"']}'
t 2 "payroll-testable where without slash refused"    tt '{"items":['"$(tbad 's|"/payroll/123/documents"|"payroll/123"|')"']}'
t 2 "payroll-testable 301-char how_to_test refused"   tt '{"items":['"$(tbad "s|Open a payroll and click Documents.|$(printf 'a%.0s' $(seq 301))|")"']}'
t 0 "payroll-testable 300-char how_to_test is fine"   tt '{"items":['"$(tbad "s|Open a payroll and click Documents.|$(printf 'a%.0s' $(seq 300))|")"']}'
tt "$TFIX" > /dev/null
t 2 "payroll-testable bad added_at refused"  tt '{"items":['"$(echo "$TI1" | sed 's/2026-11-20T15:00:00Z/yesterday/')"']}'
t 2 "payroll-testable bad testable_at refused"  tt '{"items":['"$(tbad 's/}$/,"testable_at":"yesterday"}/')"']}'
t 0 "  ...says why"                        terr '{"items":['"$(tbad 's/}$/,"testable_at":"yesterday"}/')"']}' 'ab: payroll-testable: items[0] (ROWS-6001).testable_at must be an ISO 8601 time with a zone'
t 2 "payroll-testable bad updated_at refused"  tt '{"updated_at":"soon","items":[]}'
t 2 "payroll-testable items not an array refused"  tt '{"items":{}}'
t 2 "payroll-testable extra argument refused"  node "$AB" payroll-testable '{"items":[]}' extra
t 0 "payroll-testable refusals leave the file byte-identical"  test "$(cksum < "$AB_TESTABLE_FILE")" = "$TSUM"
t 0 "  ...and leave no temp or lock files"  test -z "$(ls "$T/app/src/data" | grep -v '^board.ts$' | grep -v '^payroll.ts$' | grep -v '^payroll-testable.ts$')"
# Full replace with empty items and the seed's updated_at gives back the seed file byte for byte.
cp "$T/testable.empty" "$T/testable.seed"
TSEED_AT=$(AB_TESTABLE_FILE="$T/testable.seed" tget 't.updated_at')
t 0 "payroll-testable restores the seed byte for byte"  tt '{"items":[],"updated_at":'"$TSEED_AT"'}'
t 0 "  ...identical"                       cmp -s "$AB_TESTABLE_FILE" "$T/testable.seed"
echo 'export const payrollTestable = {};' > "$AB_TESTABLE_FILE"
t 2 "payroll-testable file without markers refused"  tt '{"items":[]}'
# payroll-path: replace Simon's list in a temp file and leave it intact on every refusal.
export AB_PATH_FILE="$T/payroll-path.json"
cp "$(dirname "$0")/../app/src/data/payroll-path.json" "$AB_PATH_FILE"
pt() { node "$AB" payroll-path "$@"; }
pterr() { pt "$1" 2>&1 | grep -qF "ab: payroll-path: $2"; }
pathget() {
  node -e 'const d=JSON.parse(require("fs").readFileSync(process.env.AB_PATH_FILE,"utf8"));console.log(JSON.stringify(eval(process.argv[1])))' "$1"
}
path_refused() {
  local name=$1
  shift
  t 2 "payroll-path $name refused" pt "$@"
  t 0 "  ...leaves the file byte-identical" cmp -s "$AB_PATH_FILE" "$T/path.before"
}
PATH_PR='{"order":2,"url":"https://github.com/ROWSHR/rows-backend/pull/2334","key":"rows-backend#2334","name":"Enable payroll","depends_on":[3,4],"state":"waiting on Cally","why_blocks":"Enables the button."}'
PATH_ISSUE='{"order":1,"url":"https://linear.app/rows/issue/ROWS-6551/payroll-fe-04j-wire-process-payroll-continue-payroll-and-resume","key":"none (serves ROWS-5670)","name":"Payroll testing","depends_on":[],"state":"no PR yet","why_blocks":"Unblocks the PR."}'
t 0 "payroll-path replaces via argument" pt '{"rows":['"$PATH_PR,$PATH_ISSUE"']}'
t 0 "  ...sorts by order and keeps free text and dependencies" test "$(pathget 'd.rows.map(r => [r.order,r.key,r.state,r.depends_on])')" = '[[1,"none (serves ROWS-5670)","no PR yet",[]],[2,"rows-backend#2334","waiting on Cally",[3,4]]]'
t 0 "  ...stamps updated_at" test "$(pathget 'Math.abs(Date.parse(d.updated_at)-Date.now()) < 60000')" = true
node -e '
  const [pr, issue] = process.argv.slice(1).map((arg) => JSON.parse(arg));
  const steps = Array.from({ length: 12 }, (_, index) => {
    const order = index + 3;
    return { ...pr, order, url: `https://github.com/ROWSHR/rows-backend/pull/${2400 + order}`,
      key: `rows-backend#${2400 + order}`, depends_on: order === 14 ? [3, 4, 5] : [], state: "open" };
  });
  console.log(JSON.stringify([...steps.reverse(), pr, issue]));
' "$PATH_PR" "$PATH_ISSUE" > "$T/path-input.json"
t 0 "payroll-path replaces with a bare 14-row array via stdin" pt - < "$T/path-input.json"
t 0 "  ...stores all 14 rows in order" test "$(pathget 'd.rows.map(r => r.order)')" = '[1,2,3,4,5,6,7,8,9,10,11,12,13,14]'
t 0 "  ...keeps the exact Linear URL" test "$(pathget 'd.rows[0].url')" = '"https://linear.app/rows/issue/ROWS-6551/payroll-fe-04j-wire-process-payroll-continue-payroll-and-resume"'
t 0 "  ...keeps the last row state and dependencies" test "$(pathget '[d.rows[13].state,d.rows[13].depends_on]')" = '["open",[3,4,5]]'
t 0 "payroll-path replaces the bare list with a wrapped list" pt '{"rows":['"$PATH_ISSUE"']}'
t 0 "  ...drops prior rows" test "$(pathget 'd.rows.map(r => r.order)')" = '[1]'
cp "$AB_PATH_FILE" "$T/path.before"
path_refused "non-object and non-array" 'null'
path_refused "invalid JSON" '{"rows":['
path_refused "extra argument" '{"rows":[]}' extra
path_refused "unknown input key" '{"rows":[],"updated_at":null}'
path_refused "non-array rows" '{"rows":{}}'
path_refused "over 40 rows" '{"rows":['"$(printf '%s,' $(seq 40))"'41]}'
path_refused "non-object row" '{"rows":[null]}'
path_refused "unknown row key" '{"rows":['"${PATH_PR%?}"',"extra":1}]}'
path_refused "zero order" '{"rows":['"${PATH_PR/\"order\":2/\"order\":0}"']}'
path_refused "fractional order" '{"rows":['"${PATH_PR/\"order\":2/\"order\":1.5}"']}'
path_refused "duplicate order" '{"rows":['"$PATH_PR,${PATH_ISSUE/\"order\":1/\"order\":2}"']}'
path_refused "duplicate URL" '{"rows":['"$PATH_PR,${PATH_PR/\"order\":2/\"order\":1}"']}'
P_BAD_URL='{"rows":['"${PATH_PR/github.com/example.com}"']}'
path_refused "bad URL" "$P_BAD_URL"
t 0 "  ...explains the bad URL" pterr "$P_BAD_URL" "rows[0].url must be a GitHub PR or Linear issue URL"
for field in key name state why_blocks; do
  path_refused "$field with wrong type" '{"rows":['"$(printf '%s' "$PATH_PR" | sed "s/\"$field\":\"[^\"]*\"/\"$field\":1/")"']}'
done
for field_limit in key:60 name:140 state:80 why_blocks:400; do
  field=${field_limit%:*}
  too_long=$(printf 'a%.0s' $(seq "$((${field_limit#*:} + 1))"))
  path_refused "$field over length" '{"rows":['"$(printf '%s' "$PATH_PR" | sed "s/\"$field\":\"[^\"]*\"/\"$field\":\"$too_long\"/")"']}'
done
for field in key name url; do
  path_refused "empty $field" '{"rows":['"$(printf '%s' "$PATH_PR" | sed "s|\"$field\":\"[^\"]*\"|\"$field\":\"\"|")"']}'
done
for invalid in '"3,4"' '["3"]' '[0]' '[-1]' '[1.5]' '[3,3]' '[2]' "[$(seq -s, 3 43)]"; do
  path_refused "depends_on $invalid" '[ '"${PATH_PR/\[3,4\]/$invalid}"' ]'
done
path_refused "missing depends_on" '[ '"${PATH_PR/\"depends_on\":\[3,4\],/}"' ]'
t 0 "payroll-path clears with a bare empty array" pt '[]'
t 0 "  ...stores the empty list" test "$(pathget 'd.rows')" = '[]'
t 0 "payroll-path restores a nonempty list" pt '['"$PATH_ISSUE"']'
t 0 "payroll-path clears with a wrapped empty array via stdin" pt <<< '{"rows":[]}'
t 0 "  ...stores the empty list" test "$(pathget 'd.rows')" = '[]'

# Documents commands use their own files, markers and locks.
cp "$T/testable.seed" "$AB_TESTABLE_FILE"
cp "$AB_TESTABLE_FILE" "$T/payroll-testable.before"
mkdir "$T/documents"
export AB_DOCUMENTS_FILE="$T/documents/documents.ts"
unset AB_DOCUMENTS_TESTABLE_FILE
DOC_TESTABLE="$T/documents/documents-testable.ts"
cp "$(dirname "$0")/../app/src/data/documents.ts" "$AB_DOCUMENTS_FILE"
cp "$(dirname "$0")/../app/src/data/documents-testable.ts" "$DOC_TESTABLE"
doc() { node "$AB" documents-refresh "$@"; }
dt() { node "$AB" documents-testable "$@"; }
docget() {
  node -e 'const [file,marker,expr]=process.argv.slice(1);const s=require("fs").readFileSync(file,"utf8");const a="/* "+marker+"-JSON-START */",z="/* "+marker+"-JSON-END */";if(s.split(a).length!==2||s.split(z).length!==2)process.exit(1);const d=JSON.parse(s.split(a)[1].split(z)[0]);console.log(JSON.stringify(eval(expr)))' "$@"
}
docfield() { docget "$AB_DOCUMENTS_FILE" DOCUMENTS "$1"; }
dtfield() { docget "$DOC_TESTABLE" DOCUMENTS-TESTABLE "$1"; }
doc_refused() {
  local cmd=$1 field=$2 actual
  shift 2
  actual=$("$cmd" "$@" 2>&1)
  local code=$?
  if [ "$code" != 2 ] || [[ "$actual" != *"$field"* ]]; then
    printf '%s\n' "exit $code, expected exit 2 and $field: $actual"
    return 1
  fi
}

DP='"parent":{"id":"ROWS-5349","title":" Library Feature "}'
D_STARTED='{"id":"ROWS-1","title":" Grant library access ","status":"In Progress","status_type":"started","label":"Backend"}'
D_DONE='{"id":"ROWS-2","title":"Upload drawer","status":"Complete","status_type":"completed","label":"Front End"}'
D_CANCELED='{"id":"ROWS-3","title":"Duplicate","status":"Duplicate","status_type":"canceled"}'
D_TODO='{"id":"ROWS-4","title":"Download","status":"To Do","status_type":"unstarted"}'
D_BACKLOG='{"id":"ROWS-5","title":"Preview","status":"Backlog","status_type":"backlog"}'
DFIX='{"updated_at":"2026-12-02T08:00:00-05:00",'"$DP"',"tickets":['"$D_DONE,$D_CANCELED,$D_STARTED,$D_TODO,$D_BACKLOG"']}'
t 0 "documents-refresh summarizes derived counts" bash -c "node '$AB' documents-refresh '$DFIX' | grep -qxF '{\"ok\":true,\"tickets\":4,\"counts\":{\"done\":1,\"in_progress\":1,\"left\":3,\"total\":4},\"updated_at\":\"2026-12-02T13:00:00.000Z\"}'"
t 0 "  ...stored counts and UTC timestamp" test "$(docfield '[d.counts,d.updated_at]')" = '[{"done":1,"in_progress":1,"left":3,"total":4},"2026-12-02T13:00:00.000Z"]'
t 0 "  ...parent and ticket URLs default, canceled ticket dropped, titles trimmed" test "$(docfield '[d.parent,d.tickets.map(t=>[t.id,t.url,t.title,t.status,t.status_type,t.label])]')" = '[{"id":"ROWS-5349","title":"Library Feature","url":"https://linear.app/rows/issue/ROWS-5349"},[["ROWS-2","https://linear.app/rows/issue/ROWS-2","Upload drawer","Complete","completed","Front End"],["ROWS-1","https://linear.app/rows/issue/ROWS-1","Grant library access","In Progress","started","Backend"],["ROWS-4","https://linear.app/rows/issue/ROWS-4","Download","To Do","unstarted",null],["ROWS-5","https://linear.app/rows/issue/ROWS-5","Preview","Backlog","backlog",null]]]'
printf '%s\n' "$DFIX" > "$T/documents.json"
cp "$AB_DOCUMENTS_FILE" "$T/documents.before"
t 0 "documents-refresh reads stdin with -" doc - < "$T/documents.json"
t 0 "documents-refresh reads stdin without an argument" doc < "$T/documents.json"
t 0 "  ...refresh round-trips byte for byte" cmp -s "$AB_DOCUMENTS_FILE" "$T/documents.before"
D_EMPTY='{"parent":{"id":"ROWS-5349","title":"Library Feature","url":"https://linear.app/rows/issue/ROWS-5349/library-feature"},"tickets":[]}'
t 0 "documents-refresh accepts empty tickets, keeps explicit parent URL, and defaults updated_at" doc "$D_EMPTY"
t 0 "  ...empty state and URL stored" test "$(docfield '[d.parent.url,d.counts,d.tickets]')" = '["https://linear.app/rows/issue/ROWS-5349/library-feature",{"done":0,"in_progress":0,"left":0,"total":0},[]]'
t 0 "  ...timestamp is current" node -e 'if (!(Math.abs(JSON.parse(process.argv[1])-Date.now())<60000)) process.exit(1)' "$(docfield 'Date.parse(d.updated_at)')"
t 0 "  ...log records ticket count" grep -qF '"op":"documents-refresh","tickets":4' "$T/app/.ab-log.jsonl"
cp "$AB_DOCUMENTS_FILE" "$T/documents.before"

t 0 "documents-refresh rejects bad JSON" doc_refused doc 'input is not valid JSON' '{"tickets":['
t 0 "documents-refresh rejects non-object input" doc_refused doc 'input must be an object' '[]'
t 0 "documents-refresh rejects unknown keys" doc_refused doc 'unknown key counts' '{"counts":{}}'
t 0 "documents-refresh validates updated_at" doc_refused doc 'updated_at' '{"updated_at":"2026-12-02T08:00:00",'"$DP"',"tickets":[]}'
t 0 "documents-refresh validates parent" doc_refused doc 'parent must be an object' '{"parent":[],"tickets":[]}'
t 0 "documents-refresh validates parent.id" doc_refused doc 'parent.id' '{"parent":{"id":"rows-5349","title":"Epic"},"tickets":[]}'
t 0 "documents-refresh validates parent.title" doc_refused doc 'parent.title' '{"parent":{"id":"ROWS-5349","title":" "},"tickets":[]}'
t 0 "documents-refresh validates parent.url" doc_refused doc 'parent.url' '{"parent":{"id":"ROWS-5349","title":"Epic","url":"/issue/ROWS-5349"},"tickets":[]}'
t 0 "documents-refresh rejects unknown parent keys" doc_refused doc 'parent has unknown key status' '{"parent":{"status":"Backlog"},"tickets":[]}'
t 0 "documents-refresh rejects non-array tickets" doc_refused doc 'tickets must be an array' '{"parent":{"id":"ROWS-5349","title":"Epic"},"tickets":{}}'
t 0 "documents-refresh validates each ticket object" doc_refused doc 'tickets[0] must be an object' '{'"$DP"',"tickets":[null]}'
t 0 "documents-refresh validates ticket ids" doc_refused doc 'tickets[0].id' '{'"$DP"',"tickets":[{"id":"ROWS-invalid"}]}'
t 0 "documents-refresh rejects duplicate ids, including canceled tickets" doc_refused doc 'tickets[1].id (ROWS-3) is a duplicate id' '{'"$DP"',"tickets":['"$D_CANCELED,$D_CANCELED"']}'
t 0 "documents-refresh rejects a ticket with its parent id" doc_refused doc 'duplicate id' '{'"$DP"',"tickets":[{"id":"ROWS-5349"}]}'
t 0 "documents-refresh validates ticket titles" doc_refused doc 'tickets[0].title' '{'"$DP"',"tickets":[{"id":"ROWS-1","title":"  "}]}'
t 0 "documents-refresh validates ticket statuses" doc_refused doc 'tickets[0].status' '{'"$DP"',"tickets":[{"id":"ROWS-1","title":"Upload"}]}'
t 0 "documents-refresh validates ticket status types" doc_refused doc 'tickets[0].status_type' '{'"$DP"',"tickets":[{"id":"ROWS-1","title":"Upload","status":"Done","status_type":"done"}]}'
t 0 "documents-refresh validates optional labels" doc_refused doc 'tickets[0].label' '{'"$DP"',"tickets":[{"id":"ROWS-1","title":"Upload","status":"Done","status_type":"completed","label":null}]}'
t 0 "documents-refresh rejects unknown ticket keys" doc_refused doc 'tickets[0] has unknown key team' '{'"$DP"',"tickets":[{"id":"ROWS-1","team":"Backend"}]}'
t 0 "documents-refresh rejects an extra argument" doc_refused doc 'usage:' "$DFIX" extra
t 0 "documents-refresh refusals leave the file unchanged" cmp -s "$AB_DOCUMENTS_FILE" "$T/documents.before"

DI1='{"title":"Library document preview","where":"https://example.rowstest.com/library","how_to_test":"Open a document.","milestone":"ROWS-5349","ticket":"ROWS-1","pr_url":"https://github.com/ROWSHR/rows-frontend/pull/1","added_at":"2026-12-02T07:00:00-05:00"}'
DI2='{"title":"Document search","where":"https://qa.rowstest.com/library?q=test","how_to_test":"Search by title.","milestone":"ROWS-9","ticket":"ROWS-2","pr_url":"https://github.com/ROWSHR/rows-frontend/pull/2"}'
DFIRST='{"updated_at":"2026-12-02T08:00:00-05:00","items":['"$DI1"']}'
t 0 "documents-testable replace" bash -c "node '$AB' documents-testable '$DFIRST' | grep -qxF '{\"ok\":true,\"mode\":\"replace\",\"items\":1,\"added\":1,\"updated\":0,\"removed\":0,\"updated_at\":\"2026-12-02T13:00:00.000Z\"}'"
t 0 "  ...file gets the epic, URL and normalized added_at" test "$(dtfield 'd.items.map(i=>[i.milestone,i.where,i.added_at])')" = '[["ROWS-5349","https://example.rowstest.com/library","2026-12-02T12:00:00.000Z"]]'
t 0 "documents-testable upsert adds via stdin -" bash -c "echo '{\"upsert\":[$DI2]}' | node '$AB' documents-testable - | grep -q '\"mode\":\"upsert\",\"items\":2,\"added\":1,\"updated\":0,\"removed\":0'"
t 0 "  ...defaults added_at and updated_at to now" node -e 'if (!JSON.parse(process.argv[1]).every(t=>Math.abs(t-Date.now())<60000))process.exit(1)' "$(dtfield '[Date.parse(d.items[1].added_at),Date.parse(d.updated_at)]')"
DUPD=$(printf '%s' "$DI1" | sed 's/,"added_at":"[^"]*"//;s/Library document preview/Preview v2/')
t 0 "documents-testable upsert updates via stdin without an argument" bash -c "echo '{\"upsert\":[$DUPD]}' | node '$AB' documents-testable | grep -q '\"items\":2,\"added\":0,\"updated\":1,\"removed\":0'"
t 0 "  ...updates in place and retains added_at" test "$(dtfield 'd.items.map(i=>[i.ticket,i.title]).concat(d.items[0].added_at)')" = '[["ROWS-1","Preview v2"],["ROWS-2","Document search"],"2026-12-02T12:00:00.000Z"]'
t 0 "documents-testable removes a stored ticket" bash -c "node '$AB' documents-testable '{\"upsert\":[],\"remove\":[\"ROWS-2\"]}' | grep -q '\"items\":1,\"added\":0,\"updated\":0,\"removed\":1'"
t 0 "  ...item removed from the file" test "$(dtfield 'd.items.map(i=>i.ticket)')" = '["ROWS-1"]'
t 0 "documents-testable full replacement keeps added_at for a known ticket" dt '{"items":['"$DUPD"']}'
t 0 "  ...timestamp preserved" test "$(dtfield 'd.items[0].added_at')" = '"2026-12-02T12:00:00.000Z"'
t 0 "  ...log records the mode and item count" grep -qF '"op":"documents-testable","mode":"upsert","items":2' "$T/app/.ab-log.jsonl"
cp "$DOC_TESTABLE" "$T/documents-testable.before"

dtbad() { printf '%s' "$DI1" | sed "$1"; }
t 0 "documents-testable rejects bare page paths" doc_refused dt 'bare page paths are not accepted' '{"items":['"$(dtbad 's|https://example.rowstest.com/library|/library|')"']}'
t 0 "documents-testable rejects a non-rowstest host" doc_refused dt '.where must be a full https URL' '{"items":['"$(dtbad 's|example.rowstest.com|rowstest.com.example.org|')"']}'
t 0 "documents-testable rejects the root domain" doc_refused dt '.where must be a full https URL' '{"items":['"$(dtbad 's|example.rowstest.com|rowstest.com|')"']}'
t 0 "documents-testable rejects HTTP" doc_refused dt '.where must be a full https URL' '{"items":['"$(dtbad 's|https://example|http://example|')"']}'
t 0 "documents-testable validates title" doc_refused dt '.title must be a non-blank string' '{"items":['"$(dtbad 's/Library document preview/ /')"']}'
t 0 "documents-testable validates how_to_test" doc_refused dt '.how_to_test is 301 chars' '{"items":['"$(dtbad "s/Open a document./$(printf '%0301d' 0)/")"']}'
t 0 "documents-testable validates ticket" doc_refused dt '.ticket must look like ROWS-1234' '{"items":['"$(dtbad 's/"ROWS-1"/"Bad id"/')"']}'
t 0 "documents-testable validates milestone" doc_refused dt '.milestone must look like ROWS-1234' '{"items":['"$(dtbad 's/"ROWS-5349"/"Epic"/')"']}'
t 0 "documents-testable validates pr_url" doc_refused dt '.pr_url must start with https://github.com/' '{"items":['"$(dtbad 's|https://github.com|https://example.org|')"']}'
t 0 "documents-testable validates added_at" doc_refused dt '.added_at must be an ISO 8601 time with a zone' '{"items":['"$(dtbad 's/2026-12-02T07:00:00-05:00/today/')"']}'
t 0 "documents-testable validates updated_at" doc_refused dt 'updated_at must be an ISO 8601 time with a zone' '{"updated_at":"today","items":[]}'
t 0 "documents-testable rejects duplicate tickets" doc_refused dt 'is a duplicate ticket' '{"upsert":['"$DI1,$DI1"']}'
t 0 "documents-testable rejects duplicate removals" doc_refused dt 'is a duplicate ticket' '{"upsert":[],"remove":["ROWS-1","ROWS-1"]}'
t 0 "documents-testable rejects ticket in upsert and remove" doc_refused dt 'is also in upsert' '{"upsert":['"$DI1"'],"remove":["ROWS-1"]}'
t 0 "documents-testable rejects unknown removals" doc_refused dt 'remove: ROWS-9 is not in the list' '{"upsert":[],"remove":["ROWS-9"]}'
t 0 "documents-testable rejects both modes" doc_refused dt 'give items (full replace) or upsert (merge by ticket), not both' '{"items":[],"upsert":[]}'
t 0 "documents-testable rejects neither mode" doc_refused dt 'give items (full replace) or upsert (merge by ticket)' '{}'
t 0 "documents-testable rejects remove with items" doc_refused dt 'remove is only allowed with upsert' '{"items":[],"remove":["ROWS-1"]}'
t 0 "documents-testable rejects unknown keys" doc_refused dt 'unknown key replace' '{"items":[],"replace":true}'
t 0 "documents-testable rejects unknown item keys" doc_refused dt 'has unknown key status' '{"items":['"$(dtbad 's/}$/,"status":"Done"}/')"']}'
t 0 "documents-testable rejects non-array items" doc_refused dt 'items must be an array' '{"items":{}}'
t 0 "documents-testable rejects bad JSON" doc_refused dt 'input is not valid JSON' '{"items":['
t 0 "documents-testable rejects an extra argument" doc_refused dt 'usage:' "$DFIRST" extra
t 0 "documents-testable refusals leave the file unchanged" cmp -s "$DOC_TESTABLE" "$T/documents-testable.before"

# Marker text inside a string remains data, with exactly one real pair of markers in each file.
D_MARKER='/* DOCUMENTS-JSON-END */'
DT_MARKER='/* DOCUMENTS-TESTABLE-JSON-START */'
t 0 "documents-refresh accepts literal marker text" doc '{"parent":{"id":"ROWS-5349","title":"'"$D_MARKER"'"},"tickets":[]}'
t 0 "  ...marker text round-trips as a title" test "$(docfield 'd.parent.title')" = '"'"$D_MARKER"'"'
t 0 "documents-testable accepts literal marker text" dt '{"items":['"${DI1/Open a document./$DT_MARKER}"']}'
t 0 "  ...marker text round-trips as testing instructions" test "$(dtfield 'd.items[0].how_to_test')" = '"'"$DT_MARKER"'"'

export AB_CRM_FILE="$T/crm.ts"
cp "$(dirname "$0")/../app/src/data/crm.ts" "$AB_CRM_FILE"
crm() { node "$AB" crm-refresh "$@"; }
CRM_FIX='{"updated_at":"2026-12-09T00:00:00Z","parent":{"id":"SYM-108","title":"CRM pipeline"},"tickets":[{"id":"SYM-109","title":"Keep /* CRM-JSON-END */ in the title","status":"Done","status_type":"completed"}]}'
t 0 "crm-refresh summarizes derived counts for SYM tickets" test "$(crm "$CRM_FIX")" = '{"ok":true,"tickets":1,"counts":{"done":1,"in_progress":0,"left":0,"total":1},"updated_at":"2026-12-09T00:00:00.000Z"}'
t 0 "crm-refresh accepts stdin and round-trips literal marker text" crm - <<< "$CRM_FIX"
t 0 "  ...stores SYM links and keeps the title" test "$(docget "$AB_CRM_FILE" CRM '[d.parent.url, d.tickets[0].url, d.tickets[0].title]')" = '["https://linear.app/rows/issue/SYM-108","https://linear.app/rows/issue/SYM-109","Keep /* CRM-JSON-END */ in the title"]'
t 0 "  ...log records the CRM refresh" grep -qF '"op":"crm-refresh","tickets":1' "$T/app/.ab-log.jsonl"
t 0 "crm-refresh refuses a bad ticket id" doc_refused crm 'tickets[0].id must look like ROWS-1234' "${CRM_FIX/SYM-109/BAD-109}"

# Test malformed and missing files, plus the shared stale-lock recovery and atomic replacement.
for project in documents-refresh documents-testable crm-refresh; do
  if [ "$project" = documents-refresh ]; then
    doc_file=$AB_DOCUMENTS_FILE; doc_cmd=doc; doc_marker=DOCUMENTS; doc_payload=$DFIX
  elif [ "$project" = documents-testable ]; then
    doc_file=$DOC_TESTABLE; doc_cmd=dt; doc_marker=DOCUMENTS-TESTABLE; doc_payload=$DFIRST
  else
    doc_file=$AB_CRM_FILE; doc_cmd=crm; doc_marker=CRM; doc_payload=$CRM_FIX
  fi
  cp "$doc_file" "$T/doc.good"
  printf 'export const data = {};\n' > "$T/doc.bad"
  cp "$T/doc.bad" "$doc_file"
  t 0 "$project refuses missing markers" doc_refused "$doc_cmd" "needs exactly one $doc_marker-JSON-START" "$doc_payload"
  t 0 "  ...wrapper left unchanged" cmp -s "$doc_file" "$T/doc.bad"
  printf '/* %s-JSON-START */\n{\n/* %s-JSON-END */\n;\n' "$doc_marker" "$doc_marker" > "$T/doc.bad"
  cp "$T/doc.bad" "$doc_file"
  t 0 "$project refuses bad file JSON" doc_refused "$doc_cmd" 'JSON does not parse' "$doc_payload"
  t 0 "  ...bad JSON left unchanged" cmp -s "$doc_file" "$T/doc.bad"
  rm "$doc_file"
  t 0 "$project refuses a missing file" doc_refused "$doc_cmd" 'file not found' "$doc_payload"
  t 0 "  ...missing file stays missing" test ! -e "$doc_file"
  cp "$T/doc.good" "$doc_file"

  mkdir "$doc_file.lock"
  node -e 'const t=Date.now()/1000-60;require("fs").utimesSync(process.argv[1],t,t)' "$doc_file.lock"
  t 0 "$project clears a stale lock" "$doc_cmd" "$doc_payload"
  t 0 "  ...lock is released after the write" test ! -e "$doc_file.lock"
  ln "$doc_file" "$T/doc.old-inode"
  cp "$doc_file" "$T/doc.good"
  mkdir "$doc_file.lock"
  (sleep 1; rmdir "$doc_file.lock") &
  doc_lock_pid=$!
  start=$(ms)
  t 0 "$project waits for a held lock before writing" "$doc_cmd" "$doc_payload"
  t 0 "  ...waited for release" test $(( $(ms) - start )) -ge 900
  wait "$doc_lock_pid"
  t 0 "  ...old inode remains intact" cmp -s "$T/doc.old-inode" "$T/doc.good"
  t 0 "  ...new file has a different inode" test ! "$doc_file" -ef "$T/doc.old-inode"
  rm "$T/doc.old-inode"
done

t 0 "documents-testable can override its file" env AB_DOCUMENTS_TESTABLE_FILE="$T/documents-testable.before" node "$AB" documents-testable '{"items":[]}'
t 0 "  ...override was written" test "$(docget "$T/documents-testable.before" DOCUMENTS-TESTABLE 'd.items')" = '[]'
t 0 "  ...default file still has its item" test "$(dtfield 'd.items.map(i=>i.ticket)')" = '["ROWS-1"]'
t 0 "documents commands leave no temp or lock files" test -z "$(find "$T/documents" -name '*.tmp' -o -name '*.lock')"
t 0 "documents commands leave payroll.ts unchanged" cmp -s "$AB_PAYROLL_FILE" "$T/payroll.seed"
t 0 "documents commands leave payroll-testable.ts unchanged" cmp -s "$AB_TESTABLE_FILE" "$T/payroll-testable.before"
cp "$AB_DOCUMENTS_FILE" "$T/documents.before"
cp "$DOC_TESTABLE" "$T/documents-testable.before"
t 0 "payroll-refresh still runs with Documents files present" pr "$PSEED"
t 0 "payroll-testable still accepts Payroll page paths" tt "$TFIX"
t 0 "Payroll commands leave documents.ts unchanged" cmp -s "$AB_DOCUMENTS_FILE" "$T/documents.before"
t 0 "Payroll commands leave documents-testable.ts unchanged" cmp -s "$DOC_TESTABLE" "$T/documents-testable.before"
# PR fields and HOT: base/head/hot on glance PR items, hot carry-over across a glance refresh, ab hot / ab unhot.
L1="https://github.com/ROWSHR/rows-backend/pull/1764"; L2="https://github.com/ROWSHR/rows-backend/pull/1800"
W1='{"title":"Analytics for Judy","who":"Allen'"'"'s re-review","link":"'"$L1"'","base":"payroll","head":"ROWS-1-analytics"}'
O1='{"title":"Tax tiers","author":"Allen","who":"Your review requested","link":"'"$L2"'","base":"main","head":"hotfix/tax"}'
glance() { echo "$1" | node "$AB" glance; }
gfield() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const g=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */"))).glance;console.log(JSON.stringify(eval(process.argv[1])))' "$1"; }
t 0 "glance with base, head on PR items"   glance '{"waiting":['"$W1"'],"tickets":[],"others":['"$O1"']}'
t 0 "  ...stored as given"                 test "$(gfield '[g.waiting[0].base,g.waiting[0].head,g.others[0].base,"hot" in g.others[0]]')" = '["payroll","ROWS-1-analytics","main",false]'
# Explicit HOT toggles: ab hot / ab unhot [--by name] write the board's hot map (keyed by the canonical PR URL), the
# glance PRs with that link, and one line per real change to the event log ($AB_EVENTS_FILE).
L3="https://github.com/ROWSHR/rows-frontend/pull/1900"; L4="https://github.com/ROWSHR/rows-backend/pull/2001"
W3='{"title":"Dark mode","who":"CI","link":"'"$L3"'"}'
node -e 'const fs=require("fs"),f=process.env.AB_FILE,s=fs.readFileSync(f,"utf8"),A="/* BOARD-JSON-START */",i=s.indexOf(A)+A.length,j=s.indexOf("/* BOARD-JSON-END */");const b=JSON.parse(s.slice(i,j));delete b.hot;fs.writeFileSync(f,s.slice(0,i)+"\n"+JSON.stringify(b,null,2)+"\n"+s.slice(j))'
OUT="$T/out.json"; EV="$AB_EVENTS_FILE"
abo() { node "$AB" "$@" > "$OUT"; }
okj() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[2],"utf8"));if(eval(process.argv[1])!==true){console.error(JSON.stringify(r));process.exit(1)}' "$1" "$OUT"; }
# hget EXPR URL: EXPR over m = board.hot[URL] (and b, the board).
hget() { node -e 'const s=require("fs").readFileSync(process.env.AB_FILE,"utf8");const A="/* BOARD-JSON-START */";const b=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* BOARD-JSON-END */")));const m=(b.hot||{})[process.argv[2]];console.log(JSON.stringify(eval(process.argv[1])))' "$1" "$2"; }
evn() { if [ -f "$EV" ]; then wc -l < "$EV" | tr -d ' '; else echo 0; fi; }
# evchk N KIND URL BY: the log has N lines and the last is exactly {at,kind,url,by} with an ISO UTC at.
evchk() { node -e 'const [n,kind,url,by]=process.argv.slice(1);const l=require("fs").readFileSync(process.env.AB_EVENTS_FILE,"utf8").split("\n");const e=JSON.parse(l.at(-2));process.exit(l.at(-1)===""&&l.length-1===+n&&JSON.stringify(Object.keys(e))==="[\"at\",\"kind\",\"url\",\"by\"]"&&e.kind===kind&&e.url===url&&e.by===by&&new Date(e.at).toISOString()===e.at?0:1)' "$@"; }
CK0=$(node "$AB" check >/dev/null 2>&1; echo $?)
t 0 "no event log yet"                     test ! -e "$EV"
t 0 "hot marks a waiting PR"               abo hot "$L1"
t 0 "  ...prints section, item with hot_by/hot_at, mark, status changed"  okj 'r.ok&&r.live&&r.status==="changed"&&r.section==="waiting"&&r.item.hot===true&&r.item.hot_by==="cli"&&r.item.hot_at===r.mark.at&&JSON.stringify(Object.keys(r.mark))==="[\"hot\",\"by\",\"at\"]"&&r.mark.hot===true&&r.mark.by==="cli"'
t 0 "  ...hot map entry, by defaults to cli"  test "$(hget '[m.hot,m.by,m.at===b.glance.waiting[0].hot_at]' "$L1")" = '[true,"cli",true]'
t 0 "  ...glance item has hot, hot_by, hot_at"  test "$(gfield '[g.waiting[0].hot,g.waiting[0].hot_by,typeof g.waiting[0].hot_at]')" = '[true,"cli","string"]'
t 0 "  ...event log created with one line {at,kind,url,by}"  evchk 1 hot "$L1" cli
t 0 "  ...event at is the mark's at"       test "$(tail -n 1 "$EV" | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8")).at))')" = "$(hget 'm.at' "$L1")"
t 0 "hot is logged"                        grep -q '"op":"hot","link":"'"$L1"'"' "$T/app/.ab-log.jsonl"
SUM=$(cksum < "$AB_FILE")
t 0 "hot again"                            abo hot "$L1" --by ethan
t 0 "  ...status unchanged, the first mark kept"  okj 'r.ok&&r.status==="unchanged"&&r.section==="waiting"&&r.mark.by==="cli"'
t 0 "  ...no new event"                    evchk 1 hot "$L1" cli
t 0 "  ...board.ts not rewritten"          test "$(cksum < "$AB_FILE")" = "$SUM"
t 0 "hot an others PR with --by"           abo hot "$L2" --by six_bot-2
t 0 "  ...custom by in mark and item"      okj 'r.status==="changed"&&r.section==="others"&&r.mark.by==="six_bot-2"&&r.item.hot_by==="six_bot-2"'
t 0 "  ...event with that by"              evchk 2 hot "$L2" six_bot-2
t 0 "  ...both hot in the file"            test "$(gfield '[g.waiting[0].hot,g.others[0].hot]')" = '[true,true]'
t 0 "glance refresh without hot keeps both markers"  glance '{"waiting":['"$W1"'],"tickets":[],"others":['"$O1"']}'
t 0 "  ...still hot, hot_by copied from the map"  test "$(gfield '[g.waiting[0].hot,g.others[0].hot,g.waiting[0].hot_by,g.others[0].hot_by]')" = '[true,true,"cli","six_bot-2"]'
t 0 "explicit hot sticks across a glance with hot:false"  glance '{"waiting":['"${W1%\}}"',"hot":false}],"tickets":[],"others":['"$O1"']}'
t 0 "  ...waiting still hot"               test "$(gfield '[g.waiting[0].hot,g.others[0].hot]')" = '[true,true]'
t 0 "explicit hot sticks across a glance that leaves the PR out"  glance '{"waiting":[],"tickets":[],"others":['"$O1"']}'
t 0 "  ...and it comes back hot"           glance '{"waiting":['"$W1"'],"tickets":[],"others":['"$O1"']}'
t 0 "  ...hot, with hot_by and hot_at"     test "$(gfield '[g.waiting[0].hot,g.waiting[0].hot_by,g.waiting[0].hot_at]')" = "$(hget '[true,"cli",m.at]' "$L1")"
# A PR with no entry in the hot map keeps the old rules: an explicit hot wins, else carry-over.
t 0 "no-entry PR: explicit hot:true"       glance '{"waiting":['"$W1,${W3%\}}"',"hot":true}],"tickets":[],"others":['"$O1"']}'
t 0 "  ...hot, no hot_by"                  test "$(gfield '[g.waiting[1].hot,"hot_by" in g.waiting[1]]')" = '[true,false]'
t 0 "no-entry PR: carry-over"              glance '{"waiting":['"$W1,$W3"'],"tickets":[],"others":['"$O1"']}'
t 0 "  ...still hot"                       test "$(gfield 'g.waiting[1].hot')" = 'true'
t 0 "no-entry PR: explicit hot:false wins" glance '{"waiting":['"$W1,${W3%\}}"',"hot":false}],"tickets":[],"others":['"$O1"']}'
t 0 "  ...not hot"                         test "$(gfield 'g.waiting[1].hot')" = 'false'
t 0 "unhot an others PR"                   abo unhot "$L2"
t 0 "  ...status changed, hot key gone, hot_by/hot_at set"  okj 'r.status==="changed"&&r.section==="others"&&!("hot" in r.item)&&r.item.hot_by==="cli"&&r.item.hot_at===r.mark.at&&r.mark.hot===false'
t 0 "  ...kept as a hot:false entry (a tombstone)"  test "$(hget '[m.hot,m.by]' "$L2")" = '[false,"cli"]'
t 0 "  ...no hot key in the file"          test "$(gfield '["hot" in g.others[0],g.others[0].hot_by]')" = '[false,"cli"]'
t 0 "  ...unhot event"                     evchk 3 unhot "$L2" cli
t 0 "unhot sticks across a glance that re-hots the PR"  glance '{"waiting":['"$W1"'],"tickets":[],"others":['"${O1%\}}"',"hot":true}]}'
t 0 "  ...not hot"                         test "$(gfield '"hot" in g.others[0]')" = 'false'
t 0 "  ...glance writes no event"          evchk 3 unhot "$L2" cli
t 0 "unhot again"                          abo unhot "$L2"
t 0 "  ...unchanged"                       okj 'r.status==="unchanged"&&r.mark.hot===false'
t 0 "  ...no event"                        evchk 3 unhot "$L2" cli
G0=$(gfield 'g')
t 0 "hot a PR in no glance list (trailing slash)"  abo hot "$L4/"
t 0 "  ...section and item null, mark set" okj 'r.ok&&r.status==="changed"&&r.section===null&&r.item===null&&r.mark.hot===true&&r.mark.by==="cli"'
t 0 "  ...stored under the canonical URL only"  test "$(hget '[m.hot,Object.keys(b.hot).filter((k)=>k.includes("2001"))]' "$L4")" = '[true,["'"$L4"'"]]'
t 0 "  ...glance unchanged"                test "$(gfield 'g')" = "$G0"
t 0 "  ...event has the canonical URL"     evchk 4 hot "$L4" cli
t 0 "unhot with ?query#fragment hits the same entry"  abo unhot "$L4?w=1#top"
t 0 "  ...now hot:false"                   test "$(hget 'm.hot' "$L4")" = 'false'
t 0 "  ...event"                           evchk 5 unhot "$L4" cli
t 0 "glance link with a trailing slash gets the canonical mark"  glance '{"waiting":['"$W1"',{"title":"T4","who":"W","link":"'"$L4"'/"}],"tickets":[],"others":[]}'
t 0 "  ...not hot, hot_by set"             test "$(gfield '["hot" in g.waiting[1],g.waiting[1].hot_by]')" = '[false,"cli"]'
t 0 "hot finds the trailing-slash glance link"  abo hot "$L4" --by abcdefghijabcdefghijabcdefghijab
t 0 "  ...waiting, item hot, 32-char by"   okj 'r.section==="waiting"&&r.item.hot===true&&r.mark.by.length===32&&r.item.hot_by===r.mark.by'
t 0 "glance accepts hot_by and hot_at"     glance '{"waiting":['"$W1"',{"title":"T","who":"W","link":"https://x.y/1","hot":true,"hot_by":"six","hot_at":"2026-11-26T10:00:00.000Z"}],"tickets":[],"others":[]}'
t 0 "  ...kept on a PR with no mark"       test "$(gfield '[g.waiting[1].hot_by,g.waiting[1].hot_at]')" = '["six","2026-11-26T10:00:00.000Z"]'
t 0 "check exits as before with the hot map"  test "$(node "$AB" check >/dev/null 2>&1; echo $?)" = "$CK0"
t 0 "lint still reads the board"           bash -c "node '$AB' lint | node -e 'if(!Array.isArray(JSON.parse(require(\"fs\").readFileSync(0,\"utf8\")).failing))process.exit(1)'"
t 0 "hot map entries are {hot,by,at}"      test "$(hget 'Object.values(b.hot).every((x)=>JSON.stringify(Object.keys(x))==="[\"hot\",\"by\",\"at\"]")' "")" = 'true'
# The event log comes after board.ts: a failed append warns on stderr, exits 0 and keeps the board write.
t 0 "event log failure still exits 0"      bash -c "AB_EVENTS_FILE='$AB_FILE/no/events.jsonl' node '$AB' hot '$L3' >/dev/null 2>'$T/err'"
t 0 "  ...warns"                           grep -qF 'ab: warning: hot written to board.ts but not to the event log' "$T/err"
t 0 "  ...the mark is on the board"        test "$(hget 'm.hot' "$L3")" = 'true'
t 0 "  ...and nothing reached the log"     test "$(evn)" = 6
SUM=$(cksum < "$AB_FILE"); EVN=$(evn)
t 2 "hot on another org refused"           node "$AB" hot https://github.com/o/r/pull/404
t 0 "  ...says why"                        bash -c "node '$AB' hot https://github.com/o/r/pull/404 2>&1 | grep -qF 'ab: hot: url must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got https://github.com/o/r/pull/404 (the org must be ROWSHR, not o)'"
t 2 "unhot on another org refused"         node "$AB" unhot https://github.com/o/r/pull/404
t 2 "hot on a PR sub-page refused"         node "$AB" hot "$L1/files"
t 2 "hot on an issue URL refused"          node "$AB" hot https://github.com/ROWSHR/rows-backend/issues/5
t 2 "hot over http refused"                node "$AB" hot http://github.com/ROWSHR/rows-backend/pull/1764
t 2 "hot on another host refused"          node "$AB" hot https://example.com/ROWSHR/rows-backend/pull/1764
t 2 "hot without a url refused"            node "$AB" hot
t 0 "  ...usage"                           bash -c "node '$AB' hot 2>&1 | grep -qF 'ab: usage: ab hot <pr-url> [--by name]'"
t 2 "hot with a non-url refused"           node "$AB" hot pull/1764
t 2 "hot with two urls refused"            node "$AB" hot "$L1" "$L2"
t 2 "--by with a space refused"            node "$AB" hot "$L1" --by "six bot"
t 2 "--by with a dot refused"              node "$AB" unhot "$L1" --by six.bot
t 2 "--by over 32 chars refused"           node "$AB" unhot "$L1" --by abcdefghijabcdefghijabcdefghijabc
t 2 "--by empty refused"                   node "$AB" unhot "$L1" --by ""
t 2 "--by without a value refused"         node "$AB" unhot "$L1" --by
t 0 "  ...says why"                        bash -c "node '$AB' unhot '$L1' --by 'a b' 2>&1 | grep -qF 'ab: unhot: --by must be 1 to 32 letters, digits, _ or -'"
t 2 "glance blank hot_by refused"          glance '{"waiting":[{"title":"T","who":"W","link":"https://x.y/1","hot_by":" "}],"tickets":[]}'
t 2 "glance non-string hot_at refused"     glance '{"waiting":[],"tickets":[],"others":[{"title":"T","author":"A","who":"W","link":"https://x.y/1","hot_at":5}]}'
t 0 "  ...says why"                        bash -c "echo '{\"waiting\":[],\"tickets\":[],\"others\":[{\"title\":\"T\",\"author\":\"A\",\"who\":\"W\",\"link\":\"https://x.y/1\",\"hot_at\":5}]}' | node '$AB' glance 2>&1 | grep -qF 'ab: glance.others[0].hot_at must be a non-blank string'"
t 0 "hot refusals log no event"            test "$(evn)" = "$EVN"
t 2 "glance blank base refused"            glance '{"waiting":[{"title":"T","who":"W","link":"https://x.y/1","base":" "}],"tickets":[]}'
t 0 "  ...says why"                        bash -c "echo '{\"waiting\":[{\"title\":\"T\",\"who\":\"W\",\"base\":\"\"}],\"tickets\":[]}' | node '$AB' glance 2>&1 | grep -qF 'ab: glance.waiting[0].base must be a non-blank string (a branch name)'"
t 2 "glance non-string head refused"       glance '{"waiting":[],"tickets":[],"others":[{"title":"T","author":"A","who":"W","link":"https://x.y/1","head":3}]}'
t 2 "glance non-boolean hot refused"       glance '{"waiting":[],"tickets":[],"others":[{"title":"T","author":"A","who":"W","link":"https://x.y/1","hot":"yes"}]}'
t 0 "  ...says why"                        bash -c "echo '{\"waiting\":[],\"tickets\":[],\"others\":[{\"title\":\"T\",\"author\":\"A\",\"who\":\"W\",\"link\":\"https://x.y/1\",\"hot\":1}]}' | node '$AB' glance 2>&1 | grep -qF 'ab: glance.others[0].hot must be true or false'"
t 0 "hot and glance refusals leave board.ts unchanged"  test "$(cksum < "$AB_FILE")" = "$SUM"
# To-do list: todo-* on a temp todos.ts (AB_TODOS_FILE), never the real one.
cp "$(dirname "$0")/../app/src/data/todos.ts" "$T/app/src/data/todos.ts"
export AB_TODOS_FILE="$T/app/src/data/todos.ts"
node -e 'const fs=require("fs"),f=process.env.AB_TODOS_FILE,s=fs.readFileSync(f,"utf8"),A="/* TODOS-JSON-START */",i=s.indexOf(A)+A.length,j=s.indexOf("/* TODOS-JSON-END */");fs.writeFileSync(f,s.slice(0,i)+"\n"+JSON.stringify({updated_at:"2026-11-26T15:00:00.000Z",items:[]},null,2)+"\n"+s.slice(j))'
cp "$AB_TODOS_FILE" "$T/todos.empty"
dget() { node -e 'const s=require("fs").readFileSync(process.env.AB_TODOS_FILE,"utf8");const A="/* TODOS-JSON-START */";const t=JSON.parse(s.slice(s.indexOf(A)+A.length,s.indexOf("/* TODOS-JSON-END */")));const by=(id)=>t.items.find(x=>x.id===id);console.log(JSON.stringify(eval(process.argv[1])))' "$1"; }
td() { local c=$1; shift; node "$AB" "$c" "$@"; }
derr() { local c=$1 j=$2 want=$3; node "$AB" "$c" "$j" 2>&1 | grep -qF "$want"; }
TODAY=$(node -e 'const p=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));console.log(p.year+"-"+p.month+"-"+p.day)')
t 0 "todo-add quick keeps date words"      td todo-add '{"id":"call-vendor","quick":"call vendor Friday 3pm p1"}'
t 0 "  ...stores the name and priority without a due" test "$(dget '[by("call-vendor").name,by("call-vendor").priority,"due" in by("call-vendor")]')" = '["call vendor Friday 3pm","urgent",false]'
t 0 "todo-add name without a date, from stdin" bash -c "echo '{\"id\":\"pay-rent\",\"name\":\"Pay rent\",\"priority\":\"low\"}' | node '$AB' todo-add | grep -q '\"id\":\"pay-rent\"'"
t 0 "  ...stores no due"                   test "$(dget '"due" in by("pay-rent")')" = false
t 0 "sets an optional legacy due date"     td todo-update '{"id":"pay-rent","due":{"date":"'"$TODAY"'"}}'
t 0 "todo-add generates an id"             bash -c "node '$AB' todo-add '{\"name\":\"Find the lease PDF\",\"parent_id\":\"call-vendor\"}' | grep -q '\"id\":\"find-the-lease-pdf-[0-9a-f]\{6\}\"'"
SUB=$(dget 't.items[2].id' | tr -d '"')
t 0 "  ...stored as a subtask, default medium"  test "$(dget '[t.items[2].parent_id,t.items[2].priority,t.items.length]')" = '["call-vendor","medium",3]'
t 0 "todo-update fields"                   td todo-update '{"id":"call-vendor","description":"Ask about the lease","priority":"high","due":{"date":"2026-12-01","time":"09:30"}}'
t 0 "  ...stored, created_at kept"         test "$(dget '[by("call-vendor").description,by("call-vendor").priority,by("call-vendor").due.time,by("call-vendor").updated_at>=by("call-vendor").created_at]')" = '["Ask about the lease","high","09:30",true]'
t 0 "todo-update null clears due and description"  td todo-update '{"id":"call-vendor","due":null,"description":null}'
t 0 "  ...cleared"                         test "$(dget '["due" in by("call-vendor"),"description" in by("call-vendor")]')" = '[false,false]'
t 0 "todo-comment with --author"           bash -c "node '$AB' todo-comment '{\"id\":\"call-vendor\",\"text\":\" Left a voicemail \"}' --author Six | grep -q '\"text\":\"Left a voicemail\",\"author\":\"Six\"'"
t 0 "todo-comment defaults to bot"         bash -c "node '$AB' todo-comment '{\"id\":\"call-vendor\",\"text\":\"Second\"}' | grep -q '\"author\":\"bot\"'"
t 0 "  ...two comments in order"           test "$(dget 'by("call-vendor").comments.map(c=>c.author)')" = '["Six","bot"]'
t 0 "todo-list --view today has the to-do due today"  bash -c "node '$AB' todo-list --view today | grep -q '\"id\":\"pay-rent\"'"
t 0 "todo-list --view upcoming lists the undated one"  bash -c "node '$AB' todo-list --view upcoming | grep -q '\"id\":\"call-vendor\"'"
t 0 "todo-list (all) lists every item"     test "$(node "$AB" todo-list | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).length)')" = 3
t 0 "todo-done"                            bash -c "node '$AB' todo-done '{\"id\":\"call-vendor\"}' | grep -q '\"status\":\"done\"'"
t 0 "  ...subtask left open"               test "$(dget '["done_at" in by("call-vendor"),"done_at" in t.items[2]]')" = '[true,false]'
t 0 "todo-done again is a no-op"           bash -c "node '$AB' todo-done '{\"id\":\"call-vendor\"}' | grep -q '\"status\":\"already-done\"'"
t 0 "todo-list --view done has it"         bash -c "node '$AB' todo-list --view done | grep -q '\"id\":\"call-vendor\"'"
t 0 "todo-reopen"                          bash -c "node '$AB' todo-reopen '{\"id\":\"call-vendor\"}' | grep -q '\"status\":\"reopened\"'"
t 0 "  ...done_at gone"                    test "$(dget '"done_at" in by("call-vendor")')" = false
t 0 "todo-reopen again is a no-op"         bash -c "node '$AB' todo-reopen '{\"id\":\"call-vendor\"}' | grep -q '\"status\":\"already-open\"'"
t 0 "todo commands are logged"             bash -c "for op in todo-add todo-update todo-comment todo-done todo-reopen; do grep -q '\"op\":\"'\$op'\"' '$T/app/.ab-log.jsonl' || exit 1; done"
DSUM=$(cksum < "$AB_TODOS_FILE")
t 2 "todo-add quick with no name refused"  td todo-add '{"quick":"p1"}'
t 0 "  ...says why"                        derr todo-add '{"quick":"p1"}' 'ab: todo-add: quick add needs a name besides the priority'
t 2 "todo-add without name or quick refused"  td todo-add '{"priority":"high"}'
t 2 "todo-add blank name refused"          td todo-add '{"name":"  "}'
t 2 "todo-add 201-char name refused"       td todo-add '{"name":"'"$(printf 'a%.0s' $(seq 201))"'"}'
t 2 "todo-add bad priority refused"        td todo-add '{"name":"x","priority":"p1"}'
t 0 "  ...says why"                        derr todo-add '{"name":"x","priority":"top"}' 'ab: todo-add: priority must be urgent, high, medium or low'
t 2 "todo-add impossible date refused"     td todo-add '{"name":"x","due":{"date":"2026-02-30"}}'
t 0 "  ...says why"                        derr todo-add '{"name":"x","due":{"date":"2026-13-01"}}' 'ab: todo-add: due.date must be a real calendar date written YYYY-MM-DD'
t 2 "todo-add bad time refused"            td todo-add '{"name":"x","due":{"date":"2026-12-01","time":"3pm"}}'
t 2 "todo-add unknown key refused"         td todo-add '{"name":"x","labels":["home"]}'
t 0 "  ...says why"                        derr todo-add '{"name":"x","labels":["home"]}' 'ab: todo-add: unknown key labels'
t 2 "todo-add unknown parent refused"      td todo-add '{"name":"x","parent_id":"nope"}'
t 2 "todo-add subtask of a subtask refused"  td todo-add '{"name":"x","parent_id":"'"$SUB"'"}'
t 0 "  ...says why"                        derr todo-add '{"name":"x","parent_id":"'"$SUB"'"}' 'is a subtask itself; subtasks go one level deep'
t 2 "todo-add duplicate id refused"        td todo-add '{"id":"call-vendor","name":"x"}'
t 2 "todo-add bad JSON refused"            td todo-add '{"name":}'
t 2 "todo-update nothing to change refused"  td todo-update '{"id":"call-vendor"}'
t 2 "todo-update own parent refused"       td todo-update '{"id":"call-vendor","parent_id":"call-vendor"}'
t 2 "todo-update parent with subtasks cannot become a subtask"  td todo-update '{"id":"call-vendor","parent_id":"pay-rent"}'
t 5 "todo-update unknown id"               td todo-update '{"id":"nope","name":"x"}'
t 0 "  ...says why"                        bash -c "node '$AB' todo-update '{\"id\":\"nope\",\"name\":\"x\"}' 2>&1 | grep -qF 'ab: todo-update: no to-do nope'"
t 2 "todo-comment blank text refused"      td todo-comment '{"id":"call-vendor","text":" "}'
t 2 "todo-comment 4001-char text refused"  td todo-comment '{"id":"call-vendor","text":"'"$(printf 'a%.0s' $(seq 4001))"'"}'
t 2 "todo-comment author twice refused"    td todo-comment '{"id":"call-vendor","text":"x","author":"Six"}' --author Six
t 5 "todo-comment unknown id"              td todo-comment '{"id":"nope","text":"x"}'
t 5 "todo-done unknown id"                 td todo-done '{"id":"nope"}'
t 2 "todo-done without id refused"         td todo-done '{}'
t 2 "todo-done bare id refused"            td todo-done call-vendor
t 5 "todo-reopen unknown id"               td todo-reopen '{"id":"nope"}'
t 2 "todo-list bad view refused"           td todo-list --view week
t 0 "todo refusals leave todos.ts unchanged"  test "$(cksum < "$AB_TODOS_FILE")" = "$DSUM"
t 0 "  ...and leave no temp or lock files"  test -z "$(ls "$T/app/src/data" | grep -v '\.ts$')"
t 0 "check passes with a good todos.ts"    node "$AB" check
cp "$AB_TODOS_FILE" "$T/todos.good"
echo 'export const todos = {};' > "$AB_TODOS_FILE"
t 2 "todo-add on todos.ts without markers refused"  td todo-add '{"name":"x"}'
t 0 "  ...says why"                        derr todo-add '{"name":"x"}' 'ab: todos file needs exactly one TODOS-JSON-START and one TODOS-JSON-END marker'
t 2 "todo-list on todos.ts without markers refused"  td todo-list
t 1 "check flags todos.ts without markers" node "$AB" check
t 0 "  ...names it"                        bash -c "node '$AB' check | grep -qF 'todos file needs exactly one TODOS-JSON-START'"
rm "$AB_TODOS_FILE"
t 2 "todo-done with no todos.ts refused"   td todo-done '{"id":"call-vendor"}'
t 0 "check does not need a todos.ts"       node "$AB" check
cp "$T/todos.good" "$AB_TODOS_FILE"
# Link guard on raise: github.com / linear.app links must be the exact PR / issue URL, and match a bare card_ref.
# Each refusal exits 2 and leaves board.ts byte-identical. Invalid explicit links carry the law q error.
lg() { local id=$1 ref=$2 link=$3; echo '{"id":"'"$id"'","title":"Evidence '"${id//-/}"'",'"$CTX"',"card_ref":'"$ref"',"question":"Review choice'"${id//-/}"'?","what_happens_after":"A.","options":[{"id":"a","label":"A"}]'"${link:+,\"link\":$link}"'}'; }
lgbad() { # name card_ref link expected-message
  local expected=$4
  if [[ "$expected" == "link must be "* ]]; then expected="law q: $expected (NO DECISION CARD WITHOUT ITS LINK)"; fi
  local s=$(cksum < "$AB_FILE"); out=$(node "$AB" raise "$(lg t-lg-bad "$2" "$3")" 2>&1); got=$?
  if [ $got = 2 ] && [ "$out" = "ab: raise: $expected" ] && [ "$(cksum < "$AB_FILE")" = "$s" ]; then pass=$((pass+1)); echo "PASS link guard refuses: $1"
  else fail=$((fail+1)); echo "FAIL link guard refuses: $1 (exit $got, board $([ "$(cksum < "$AB_FILE")" = "$s" ] && echo same || echo CHANGED)): $out"; fi; }
GHW='link must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got'
LNW='link must be a Linear issue URL of the form https://linear.app/rows/issue/<KEY-N>, got'
lgbad "http:// GitHub link"        null '"http://github.com/ROWSHR/rows-frontend/pull/1550"' "$GHW http://github.com/ROWSHR/rows-frontend/pull/1550 (it must use https://)"
lgbad "GitHub link, other org"     null '"https://github.com/evilcorp/rows-frontend/pull/1550"' "$GHW https://github.com/evilcorp/rows-frontend/pull/1550 (the org must be ROWSHR, not evilcorp)"
lgbad "GitHub issues/ path"        null '"https://github.com/ROWSHR/rows-frontend/issues/1550"' "$GHW https://github.com/ROWSHR/rows-frontend/issues/1550 (it must be a /pull/ URL, not /issues/)"
lgbad "GitHub tree/ path"          null '"https://github.com/ROWSHR/rows-frontend/tree/main"' "$GHW https://github.com/ROWSHR/rows-frontend/tree/main (it must be a /pull/ URL, not /tree/)"
lgbad "GitHub link, no PR number"  null '"https://github.com/ROWSHR/rows-frontend/pull/"' "$GHW https://github.com/ROWSHR/rows-frontend/pull/ (the PR number is missing)"
lgbad "Linear wrong workspace"     null '"https://linear.app/acme/issue/ROWS-5054"' "$LNW https://linear.app/acme/issue/ROWS-5054 (the workspace must be rows, not acme)"
lgbad "look-alike github.com.evil.io"  null '"https://github.com.evil.io/ROWSHR/rows-frontend/pull/1550"' "$GHW https://github.com.evil.io/ROWSHR/rows-frontend/pull/1550 (the host must be exactly github.com)"
lgbad "look-alike linear.app@x"    null '"https://linear.app@evil.io/rows/issue/ROWS-5054"' "$LNW a URL with user:password@ (it has credentials before the host)"
lgbad "bad card_ref URL, no link"  '"https://github.com/ROWSHR/rows-frontend/issues/1550"' "" "card_ref must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got https://github.com/ROWSHR/rows-frontend/issues/1550 (it must be a /pull/ URL, not /issues/)"
lgbad "PR number mismatch"         '"#1550"' '"https://github.com/ROWSHR/rows-frontend/pull/1986"' "link PR number 1986 does not match card_ref #1550"
lgbad "repo mismatch"              '"rows-backend#1550"' '"https://github.com/ROWSHR/rows-frontend/pull/1550"' "link repo rows-frontend does not match card_ref rows-backend#1550"
lgbad "kind mismatch (PR ref, Linear link)"  '"#1550"' '"https://linear.app/rows/issue/ROWS-1550"' "link is a Linear issue URL but card_ref #1550 is a PR; use https://github.com/ROWSHR/<repo>/pull/1550"
lgbad "ticket key mismatch"        '"ROWS-5054"' '"https://linear.app/rows/issue/ROWS-5055"' "link ticket ROWS-5055 does not match card_ref ROWS-5054"
lgbad "bare ref, non-PR link"      '"#1550"' '"https://example.com/pr/1550"' "link must be a PR or issue URL: use https://github.com/ROWSHR/<repo>/pull/<number> or https://linear.app/rows/issue/<KEY-N>"
lgok() { t 0 "link guard allows: $1" node "$AB" raise "$(lg "$2" "$3" "$4")"; }
lgok "good PR URL"                 t-lg-pr '"rows-frontend#1550"' '"https://github.com/ROWSHR/rows-frontend/pull/1550"'
lgok "good PR URL with /files?x#y" t-lg-pr2 '"#1550"' '"https://github.com/ROWSHR/rows-frontend/pull/1550/files?w=1#top"'
lgok "good Linear URL with slug"   t-lg-lin1 '"rows-5054"' '"https://linear.app/rows/issue/ROWS-5054/emergency-contact"'
lgok "good Linear URL (rows)"      t-lg-lin2 '"ROWS-5054"' '"https://linear.app/rows/issue/ROWS-5054"'
lgok "bare PR ref, no link"        t-lg-bare '"rows-frontend#1550"' ''
lgok "ticket key, no link"         t-lg-key '"ROWS-4382"' ''
lgok "null card_ref, no link"      t-lg-null null ''
lgok "plain-words card_ref"        t-lg-words '"Coolify preview"' ''
lgok "URL on another host"         t-lg-other '"https://rowsone.slack.com/archives/D1/p1"' ''
lgok "link only (fills card_ref)"  t-lg-only null '"https://github.com/ROWSHR/rows-backend/pull/1764"'
t 0 "  ...link stored, card_ref filled, printed card links it"  bash -c "node -e 'const d=JSON.parse(process.argv[1]).d;if(d.link!==\"https://github.com/ROWSHR/rows-backend/pull/1764\"||d.card_ref!==d.link)process.exit(1)' '$(dx t-lg-only)' && node '$AB' raise '$(lg t-lg-only null '"https://github.com/ROWSHR/rows-backend/pull/1764"')' | grep -qF '\"link\": \"https://github.com/ROWSHR/rows-backend/pull/1764\"'"
t 0 "  ...link and bare card_ref both stored"  node -e 'const d=JSON.parse(process.argv[1]).d;if(d.card_ref!=="rows-frontend#1550"||d.link!=="https://github.com/ROWSHR/rows-frontend/pull/1550")process.exit(1)' "$(dx t-lg-pr)"
lgre() { local s=$(cksum < "$AB_FILE"); out=$(node "$AB" raise "$(lg t-lg-pr '"rows-frontend#1550"' '"https://github.com/ROWSHR/rows-frontend/pull/1986"')" 2>&1); got=$?
  [ $got = 2 ] && [ "$out" = "ab: raise: link PR number 1986 does not match card_ref rows-frontend#1550" ] && [ "$(cksum < "$AB_FILE")" = "$s" ]; }
t 0 "re-raise of an existing card is validated too (exit 2, board.ts unchanged)"  lgre
t 2 "link that is not a string refused"  node "$AB" raise "$(lg t-lg-num null 1550)"
t 0 "lint and check flag none of the cards with a link"  bash -c "{ node '$AB' lint; echo; node '$AB' check; } | node -e 'const [l,c]=require(\"fs\").readFileSync(0,\"utf8\").split(/\n(?=\{)/).map(JSON.parse);if(JSON.stringify([l.failing,c.problems]).includes(\"t-lg-\"))process.exit(1)'"
t 0 "  ...check still parses the board with link stored"  bash -c "node '$AB' check | grep -q t-lg-pr"

t 0 "law q: raise and lint-card enforce exact PR and ticket links" node - "$AB" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const ab = process.argv[2];
const board = process.env.AB_FILE;
const pull = (number, repo = "rows-backend") => `https://github.com/ROWSHR/${repo}/pull/${number}`;
const link = pull(1800);
const card = {
  id: "law-q-download",
  title: "ExampleUser review: download PR 1800 nit",
  context: "ExampleUser wants a constant for the download name.",
  question: "Should ExampleBot fix the download name nit?",
  what_happens_after: "ExampleBot applies the chosen fix.",
  options: [{ id: "fix", label: "Fix the nit" }],
  blocking: false,
  checked_against: ["plans/test.md"],
};
const run = (command, payload) => spawnSync(process.execPath, [ab, command, JSON.stringify(payload)], { encoding: "utf8" });
function deny(payload, diagnostic) {
  const before = readFileSync(board, "utf8");
  const raise = run("raise", payload);
  assert.equal(raise.status, 2, raise.stderr);
  assert.match(raise.stderr, /^ab: raise: law q:/);
  assert.match(raise.stderr, diagnostic);
  assert.equal(readFileSync(board, "utf8"), before);
  const lint = run("lint-card", payload);
  assert.equal(lint.status, 2);
  assert.deepEqual(JSON.parse(lint.stdout), {
    ok: false, law: "q", error: raise.stderr.trim().replace(/^ab: raise: /, ""),
  });
}
function allow(payload) {
  const raise = run("raise", payload);
  assert.equal(raise.status, 0, raise.stderr);
}
deny(card, /card names PR 1800/);
allow({ ...card, link });
deny(card, /card names PR 1800/); // Re-raise requires evidence in its own payload.
allow({ ...card, context: `ExampleUser wants a constant for the download name (${link}).` });
allow({ ...card, title: "ExampleUser review: download nit", context: `ExampleUser reviewed the changes to the download name at ${link}.` });
deny({ ...card, link: pull(2003) }, /card names PR 1800/);
deny({ ...card, link: "invalid-url" }, /link must be a PR or issue URL/);
deny({ ...card, link: `http://github.com/ROWSHR/rows-backend/pull/1800` }, /must use https/);
deny({ ...card, context: `ExampleUser reviewed the changes at http://github.com/ROWSHR/rows-backend/pull/1800.` }, /context must be a GitHub PR URL/);
allow({ ...card, title: "Check UTF-8, ISO-8601 and COVID-19 examples", context: "Include SHA-256 and X-12 in the download examples." });
for (const spelling of ["#1800", "ROWS-BACKEND#1800", "PR #1800", "pr1800", "Pull 1800"]) {
  const payload = { ...card, title: `Fix the download nit in ${spelling}` };
  deny(payload, /card names PR .*1800/);
  allow({ ...payload, card_ref: link });
}
deny({ ...card, title: "Fix rows-frontend#1800 download nit", link }, /rows-frontend#1800/);
const ticket = "https://linear.app/rows/issue/ROWS-5054/address";
const mixed = { ...card, link, question: "Does the fix also resolve rows-5054?" };
deny(mixed, /card names ticket ROWS-5054/);
deny({ ...mixed, card_ref: ticket.replace("5054", "5055") }, /card names ticket ROWS-5054/);
allow({ ...mixed, card_ref: ticket });
JS

t 0 "law q: lint-card replays all four decision cards without writing the board" node - "$AB" "$(dirname "$0")/../app/test/fixtures/replay-unlinked-cards.json" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const [ab, fixture] = process.argv.slice(2);
const cards = JSON.parse(readFileSync(fixture, "utf8"));
const before = readFileSync(process.env.AB_FILE, "utf8");
assert.equal(cards.length, 4);
// Replay the original raise payloads without the server-owned fields from the stored cards.
for (const { answer, updated_at, ...card } of cards) {
  const lint = (payload) => spawnSync(process.execPath, [ab, "lint-card", JSON.stringify(payload)], { encoding: "utf8" });
  const number = card.id.split("-").at(-1);
  card.checked_against = ["plans/test.md"];
  const denied = lint(card);
  assert.equal(denied.status, 2, card.id);
  const { ok, law, error } = JSON.parse(denied.stdout);
  assert.equal(ok, false);
  assert.equal(law, "q");
  assert.ok(error.includes(`card names PR ${number}`), error);
  const allowed = lint({ ...card, link: `https://github.com/ROWSHR/rows-backend/pull/${number}` });
  assert.equal(allowed.status, 0, allowed.stdout);
  assert.deepEqual(JSON.parse(allowed.stdout), { ok: true });
}
assert.equal(readFileSync(process.env.AB_FILE, "utf8"), before);
JS

PIN="https://github.com/ROWSHR/rows-backend/pull/1844"
PIN_LOWER="https://github.com/rowshr/rows-backend/pull/1844"
PIN_OTHER="https://github.com/another-owner/another.repo/pull/3"
t 0 "hotfix list starts empty" test "$(node "$AB" hotfix-list)" = '[]'
t 0 "hotfix track accepts a PR URL with query and fragment" node "$AB" hotfix-track "$PIN/?tab=files#top"
t 0 "hotfix track is idempotent across URL case" test "$(node "$AB" hotfix-track "$PIN_LOWER")" = "{\"ok\":true,\"url\":\"$PIN_LOWER\",\"status\":\"unchanged\"}"
t 0 "hotfix track accepts another owner and repo" node "$AB" hotfix-track "$PIN_OTHER"
t 0 "hotfix list has one canonical entry per pin" test "$(node "$AB" hotfix-list)" = "[\"$PIN\",\"$PIN_OTHER\"]"
t 0 "hotfix pins are stored beside src" node -e 'const fs = require("node:fs"); require("node:assert/strict").deepEqual(JSON.parse(fs.readFileSync(process.argv[1], "utf8")), process.argv.slice(2))' "$T/app/.hotfix-pins.json" "$PIN" "$PIN_OTHER"
for bad in "https://example.com/owner/repo/pull/3" "https://github.com/owner/repo/issues/3" "$PIN/files" "${PIN}abc"; do
  t 2 "hotfix track rejects $bad" node "$AB" hotfix-track "$bad"
  t 2 "hotfix untrack rejects $bad" node "$AB" hotfix-untrack "$bad"
done
t 0 "hotfix untrack accepts different URL case" node "$AB" hotfix-untrack "$PIN_LOWER"
t 0 "hotfix untrack is idempotent" test "$(node "$AB" hotfix-untrack "$PIN")" = "{\"ok\":true,\"url\":\"$PIN\",\"status\":\"unchanged\"}"
t 0 "hotfix untrack removes only the specified pin" test "$(node "$AB" hotfix-list)" = "[\"$PIN_OTHER\"]"

seed "[]"
t 0 "stale card refusals and sweep" node - "$AB" "$D" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, openSync, closeSync } = require("node:fs");
const [ab, payload] = process.argv.slice(2);
const pull = (n) => "https://github.com/ROWSHR/rows-backend/pull/" + n;
const card = { ...JSON.parse(payload), id: "cover-linked", link: pull(2257),
  title: "Payroll regional caps", question: "Preserve regional caps for retroactive payroll?",
  created_at: "2026-12-03T00:00:00Z" };
const board = () => readFileSync(process.env.AB_FILE, "utf8");
function run(args, env = {}) {
  const outputPath = process.env.AB_FILE + ".coverage-output";
  const output = openSync(outputPath, "w");
  try {
    const result = spawnSync(process.execPath, [ab, ...args], {
      encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", output, "pipe"],
    });
    return { ...result, stdout: readFileSync(outputPath, "utf8") };
  } finally {
    closeSync(output);
  }
}
const raise = (d, env) => run(["raise", JSON.stringify(d)], env);
function allow(d, env) {
  const r = raise(d, env);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).card;
}
function refuse(d, code, details, env) {
  const before = board();
  const r = raise(d, env);
  assert.equal(r.status, code, r.stderr);
  for (const detail of details) assert.ok(r.stderr.includes(detail), r.stderr);
  assert.equal(board(), before);
}
for (const checked_against of [undefined, [], ["  "], [1], "plans/test.md", Array(31).fill("plan")]) {
  const invalid = { ...card, checked_against };
  refuse(invalid, 2, ["checked_against"]);
  const lint = run(["lint-card", JSON.stringify(invalid)]);
  assert.equal(lint.status, 2);
  assert.match(JSON.parse(lint.stdout).error, /checked_against/);
}
const merged = { FAKE_GH_MERGED: "2257" };
const mergedLine = "PR " + pull(2257) + " is MERGED (2026-12-04T23:21:07Z)";
// BD-12: a merged or closed subject or blocks PR never covers a card at raise (lint reports it stale instead).
allow({ ...card, blocking: true, blocks: "Ship rows-backend #2283" }, { ...merged, FAKE_GH_CLOSED: "2283" });
refuse(card, 3, ["ab: raise: could not read PR state: fixture: PR lookup failed"], { FAKE_GH_FAIL: "2257" });
// GraphQL quota out (the Dec 10 raise): the PR reads fall back to REST, and say so when that fails too.
const limited = { FAKE_GH_RATELIMIT: "1" };
allow(card, { ...limited, ...merged });
refuse(card, 3, ["rate limit already exceeded", "REST fallback failed: fixture: REST down"], { ...limited, FAKE_GH_REST_FAIL: "1" });
allow(card, limited);
// GraphQL and REST both rate limited: one short backoff and retry, then exit 6 with the reset time, never exit 3.
const bothOut = { ...limited, FAKE_GH_REST_RATELIMIT: "1", AB_RL_BACKOFF_MS: "10" };
const resetAt = Math.floor(Date.now() / 1000) + 1800;
const hhmm = new Date(resetAt * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
refuse(card, 6, [`ab: raise: GitHub rate limit (GraphQL and REST), retry after ${hhmm} ET`], { ...bothOut, FAKE_GH_RESET: String(resetAt) });
refuse(card, 6, ["ab: raise: GitHub rate limit (GraphQL and REST), retry after a few minutes"], bothOut);
const onceFile = require("node:path").join(require("node:os").tmpdir(), `ab-rl-once-${process.pid}`);
require("node:fs").writeFileSync(onceFile, "");
allow(card, { FAKE_GH_RATELIMIT_ONCE: onceFile, FAKE_GH_REST_RATELIMIT: "1", AB_RL_BACKOFF_MS: "10" });
assert.ok(!require("node:fs").existsSync(onceFile));
allow(card);
assert.deepEqual(JSON.parse(board().split("/* BOARD-JSON-START */")[1].split("/* BOARD-JSON-END */")[0])
  .decisions[0].checked_against, card.checked_against);

const related = { ...card, id: "cover-related", link: pull(2283), title: "Batch7 recovery registry", question: "Retain batch7 recovery registry buffers?" };
const createdAt = "2026-12-04T00:00:00Z";
const list = { FAKE_GH_LIST: JSON.stringify([2283, 2284, 2285].map((number) => ({
  number, title: related.title, state: number === 2284 ? "CLOSED" : "OPEN", createdAt, url: pull(number),
}))) };
// BD-12: an open PR sharing only title words, or a merged PR on the blocked ticket, does not cover at raise.
allow(related, list);
allow({ ...related, blocking: true, blocks: "Ship ROWS-7000" }, {
  FAKE_GH_LIST: JSON.stringify([{ number: 2287, title: "ROWS-7000 Improve billing", state: "MERGED", createdAt, url: pull(2287) }]),
});
allow(related);
allow({ ...related, id: "cover-fresh", title: "Batch7 checksum format", question: "Use separate recovery registry checksums?",
  created_at: "2026-12-05T00:00:00Z", link: pull(2286) });

const prior = { ...card, id: "cover-prior", link: undefined, title: "Invoice currency display", question: "Show invoice currency codes beside totals?" };
const noGh = { AB_GH: "/missing-gh" };
allow(prior, noGh);
const duplicate = { ...prior, id: "cover-duplicate" };
refuse(duplicate, 4, ["refusing: cover-duplicate is a duplicate of open_card cover-prior (same ask)"], noGh);
const answer = run(["answer", prior.id, "a", "--by", "chat", "--at", "2026-12-04T12:00:00Z"]);
assert.equal(answer.status, 0, answer.stderr);
refuse(duplicate, 4, ["duplicate of answered_card cover-prior (same ask, answered: A (2026-12-04T12:00:00Z))"], noGh);
refuse({ ...duplicate, supersedes: prior.id }, 4,
  ["refusing: supersedes cover-prior was not answered with a custom correction"], noGh);

const original = { ...card, id: "cover-custom", link: pull(2262),
  title: "Runner workspace permissions", question: "Change runner workspace ownership?" };
assert.equal("supersedes" in allow(original), false);
const corrected = { ...original, id: "cover-corrected", supersedes: original.id,
  title: "Organization runner workspace permissions", question: "Can ExampleBot change runner workspace ownership on the organization runner?" };
refuse(corrected, 4, ["refusing: supersedes cover-custom was not answered with a custom correction"], noGh);
const correction = run(["answer", original.id, "--custom", "Name the runner.", "--by", "app"], noGh);
assert.equal(correction.status, 0, correction.stderr);
refuse({ ...corrected, supersedes: undefined }, 4, ["duplicate of answered_card cover-custom (same ask, answered: Name the runner."]);
refuse({ ...corrected, supersedes: "cover-missing" }, 4,
  ["refusing: supersedes cover-missing is not a card on the board"], noGh);
refuse({ ...duplicate, supersedes: original.id }, 4,
  ["refusing: supersedes cover-custom is unrelated to this card"], noGh);
for (const supersedes of [null, 123, "Cover-Custom", corrected.id]) {
  refuse({ ...corrected, supersedes }, 4, ["refusing: supersedes"], noGh);
}
assert.equal(allow(corrected).supersedes, original.id);
assert.equal(JSON.parse(board().split("/* BOARD-JSON-START */")[1].split("/* BOARD-JSON-END */")[0])
  .decisions.find(({ id }) => id === corrected.id).supersedes, original.id);
refuse({ ...corrected, id: "cover-another" }, 4, ["duplicate of open_card cover-corrected (same ask)"]);

const unknown = run(["lint"], { FAKE_GH_FAIL: "2257" });
assert.equal(unknown.status, 0, unknown.stderr);
assert.deepEqual(JSON.parse(unknown.stdout).unknown, [{ id: card.id, error: "fixture: PR lookup failed" }]);
const log = process.env.AB_FILE + ".gh-log";
const before = board();
const sweep = run(["lint"], { ...merged, ...list, FAKE_GH_LOG: log });
assert.equal(sweep.status, 1, sweep.stderr);
assert.deepEqual(JSON.parse(sweep.stdout), { ok: false, failing: [], stale: [
  { id: card.id, covered_by: [mergedLine] },
  { id: related.id, covered_by: ["PR " + pull(2285) + " is OPEN (" + createdAt + ")"] },
], unknown: [] });
assert.equal(readFileSync(log, "utf8").match(/^pr list /gm).length, 1);
assert.equal(board(), before);
JS

# Replay the real Dec 10 false positive: be2363-resolve-ethan-comment-1210 (may ExampleBot resolve Ethan's wording comment and merge)
# was refused as covered by be2363-dev-first-waive-1210 (waive the dev-first order) only because both name rows-backend #2363.
t 0 "replay: a different question on the same PR is raised, the same question reworded is refused (be2363)" node - "$AB" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const [ab] = process.argv.slice(2);
const file = process.env.AB_FILE, saved = readFileSync(file, "utf8");
const [A, Z] = ["/* BOARD-JSON-START */", "/* BOARD-JSON-END */"];
const pr = "https://github.com/ROWSHR/rows-backend/pull/2363";
const waive = {
  id: "be2363-dev-first-waive-1210", title: "Payroll CI job timeouts before dev?",
  context: "ExampleBot's PR adds a time cap to the payroll test jobs so hung runs stop instead of blocking the queue. Cally failed it only because its ticket says the same cap lands on dev first, and that dev change is ExampleUser's own PR, still a draft that no bot touches.",
  question: "Let the payroll test job cap merge before ExampleUser's dev cap?",
  what_happens_after: "Waive: Cally re-gates the payroll PR without the dev-first rule and it merges once CI and the gate are clean; ExampleUser's dev PR lands whenever they finish. Wait: the payroll PR sits until ExampleUser's dev PR merges.",
  options: [{ id: "waive", label: "Waive it, cap payroll jobs now" }, { id: "wait", label: "Wait for ExampleUser's dev cap first" }],
  blocking: true, blocks: "rows-backend 2363 payroll test job timeouts (ROWS-6672)", link: pr,
  checked_against: ["Cally FAIL review 6287106193 on rows-backend 2363 at 3ed7340: dev cap must land first", "ROWS-6672 ticket order: dev cap first",
    "rows-backend 2359 is ExampleUser's draft, no fleet writer", "ExampleBot 2:53 PM: PR body fix done"],
  card_ref: pr, priority: "high", created_at: "2026-12-10T19:53:46.675Z", updated_at: "2026-12-10T20:02:56.943Z",
  answer: { answer: "waive", answer_label: "Waive it, cap payroll jobs now", answered_by: "app", answered_at: "2026-12-10T20:02:47.440Z" },
};
const resolve = {
  id: "be2363-resolve-ethan-comment-1210", title: "Your open comment holds the payroll job caps merge",
  context: "Your review comment on the payroll test job timeouts PR (https://github.com/ROWSHR/rows-backend/pull/2363) asked for one wording fix, which ExampleBot made and replied to. Cally passed and ExampleUser approved, but bots may not resolve a human's comment, so it waits on you.",
  question: "Should ExampleBot resolve your wording comment on the payroll test job timeouts PR and merge?",
  what_happens_after: "ExampleBot resolves the thread, merges into payroll with --match-head-commit, sets ROWS-6672 Done and watches the first capped hung job.",
  options: [{ id: "resolve", label: "Resolve it, ExampleBot merges" }, { id: "self", label: "I will resolve it on GitHub myself" }],
  blocking: true, blocks: "Merge of the payroll test timeouts PR, rows-backend #2363, into payroll",
  checked_against: ["ExampleBot's report of thread PRRT_kwDONqQh287CHdWm", "Cally PASS at 84a15ee", "ExampleUser approval at 84a15ee"], link: pr,
};
try {
  const b = JSON.parse(saved.split(A)[1].split(Z)[0]);
  b.decisions = [waive];
  writeFileSync(file, saved.split(A)[0] + A + "\n" + JSON.stringify(b, null, 2) + "\n" + Z + saved.split(Z)[1]);
  const raise = (d) => spawnSync(process.execPath, [ab, "raise", JSON.stringify(d)], { encoding: "utf8", env: { ...process.env, FAKE_GH_LIST: "[]" } });
  const { answer, priority, created_at, updated_at, ...ask } = waive;
  const covered = /refusing: .* is a duplicate of answered_card be2363-dev-first-waive-1210 \(same ask, answered: /;
  for (const dup of [
    { ...ask, id: "be2363-dev-first-waive-again-1210" },
    { ...ask, id: "be2363-dev-first-reworded-1210", title: "Payroll test job cap ahead of ExampleUser's dev cap?",
      question: "Waive the dev-first order so the payroll test job cap merges before ExampleUser's dev cap?",
      options: [{ id: "waive", label: "Waive dev-first, merge payroll cap now" }, { id: "wait", label: "Hold for ExampleUser's dev cap" }] },
  ]) {
    const r = raise(dup);
    assert.equal(r.status, 4, dup.id + ": " + r.stderr);
    assert.match(r.stderr, covered, dup.id);
  }
  const r = raise(resolve);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(readFileSync(file, "utf8").split(A)[1].split(Z)[0]).decisions.some(({ id }) => id === resolve.id));
} finally {
  writeFileSync(file, saved);
}
JS

# Replay the real Dec 10 false positive: flaky-timeout-scale-2400-1210 (merge the example timeout PR rows-backend #2400)
# was refused as covered by "PR .../2186 is OPEN" only because its blocks named #2186's ticket (ROWS-9999).
t 0 "replay: a PR card is not covered by an open PR it only unblocks; true duplicates still exit 4 (2400)" node - "$AB" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const [ab] = process.argv.slice(2);
const file = process.env.AB_FILE, saved = readFileSync(file, "utf8");
const [A, Z] = ["/* BOARD-JSON-START */", "/* BOARD-JSON-END */"];
const pull = (n) => "https://github.com/ROWSHR/rows-backend/pull/" + n;
const list = JSON.stringify([
  { number: 2186, title: "ROWS-9999: Payroll BE-24e: Submit a payroll: check the gates and queue the close", state: "OPEN", createdAt: "2026-12-03T01:00:50Z", url: pull(2186) },
  { number: 2400, title: "Scale the NCS flaky test check timeout with the number of modified test files", state: "OPEN", createdAt: "2026-12-11T00:27:37Z", url: pull(2400) },
]);
const card = {
  id: "flaky-timeout-scale-2400-1210", title: "Merge the example timeout fix?",
  context: "The example workflow PR scales the NCS flaky test check timeout with the number of modified test files (10 + 3 per file, 45 to 120 minutes). It is a .github change, so it needs your words to merge. Ticket: https://linear.app/rows/issue/ROWS-9999",
  question: "Should the example flaky check timeout PR, rows-backend #2400, merge into payroll?",
  what_happens_after: "Merge: the author merges after Cally PASS and ExampleUser's review, and #2186 picks it up when payroll merges into its branch. Hold: #2186 stays stuck on the 45-minute cap.",
  options: [{ id: "merge", label: "Merge it" }, { id: "hold", label: "Hold" }],
  blocking: true, blocks: "Submit a payroll gates PR, rows-backend #2186 (ROWS-9999): its Flaky Test Check times out at 45 minutes",
  checked_against: ["rows-backend #2400 head 68f7a93a", "rows-backend #2186 Flaky Test Check run 48658140475", "withdrawn #2186 flaky-limit card 4:13 PM"],
  link: pull(2400),
};
const raise = (d) => spawnSync(process.execPath, [ab, "raise", JSON.stringify(d)], { encoding: "utf8", env: { ...process.env, FAKE_GH_LIST: list } });
const empty = () => {
  const b = JSON.parse(saved.split(A)[1].split(Z)[0]);
  b.decisions = [];
  writeFileSync(file, saved.split(A)[0] + A + "\n" + JSON.stringify(b, null, 2) + "\n" + Z + saved.split(Z)[1]);
};
try {
  // The ticket in the ask too (the card links ROWS-9999): #2186 is still only the PR this card unblocks.
  empty();
  const r0 = raise({ ...card, question: card.question + " The fix unblocks ROWS-9999." });
  assert.equal(r0.status, 0, r0.stderr);
  empty();
  const r = raise(card);
  assert.equal(r.status, 0, r.stderr);
  // True duplicates still refuse: a reworded re-raise on the same subject PR while the card is open...
  const dup = raise({ ...card, id: "flaky-timeout-scale-2400-again-1210", title: "Merge the timeout fix?" });
  assert.equal(dup.status, 4, dup.stderr);
  assert.match(dup.stderr, /duplicate of open_card flaky-timeout-scale-2400-1210 \(same ask\)/);
  // ...the same id once answered...
  assert.equal(spawnSync(process.execPath, [ab, "answer", card.id, "merge", "--by", "chat"], { encoding: "utf8" }).status, 0);
  const again = raise(card);
  assert.equal(again.status, 4, again.stderr);
  assert.match(again.stderr, /already answered/);
  // BD-12: a merged PR sharing the blocked ticket no longer covers: a follow-up on shipped work is a new decision.
  empty();
  const shipped = spawnSync(process.execPath, [ab, "raise", JSON.stringify({ ...card, id: "flaky-timeout-scale-2400-shipped-1210", title: "Scale flaky timeout for the gates PR?", question: "Raise the flaky check cap?" })],
    { encoding: "utf8", env: { ...process.env, FAKE_GH_LIST: list.replace('"OPEN","createdAt":"2026-12-03', '"MERGED","mergedAt":"2026-12-10T23:00:00Z","createdAt":"2026-12-03') } });
  assert.equal(shipped.status, 0, shipped.stderr);
} finally {
  writeFileSync(file, saved);
}
JS

# Replay the real Dec 10 false positive: pr2189-resolve-ethan-threads-1210 (may ExampleBot resolve Ethan's threads on open #2189)
# had to link merged sibling #2188 (law q: the context names it) and was refused as "covered: PR #2188 is MERGED".
t 0 "replay: a merged PR named only in the text does not cover; since BD-12 a merged subject or blocks PR does not either (2189)" node - "$AB" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const [ab] = process.argv.slice(2);
const file = process.env.AB_FILE, saved = readFileSync(file, "utf8");
const [A, Z] = ["/* BOARD-JSON-START */", "/* BOARD-JSON-END */"];
const pull = (n) => "https://github.com/ROWSHR/rows-backend/pull/" + n;
const card = {
  id: "pr2189-resolve-ethan-threads-1210", title: "Your two review threads hold the payroll PR",
  context: "ExampleBot answered both of your review threads on the payroll PR (" + pull(2189) + "). Its sibling " + pull(2188) + " already merged. Bots may not resolve a human's thread, so it waits on you.",
  question: "May ExampleBot resolve your two review threads on rows-backend #2189?",
  what_happens_after: "Resolve: ExampleBot resolves both threads and the PR goes on to merge. Self: you resolve them on GitHub.",
  options: [{ id: "resolve", label: "ExampleBot resolves them" }, { id: "self", label: "I will resolve them myself" }],
  blocking: true, blocks: "Merge of the payroll PR, rows-backend #2189",
  checked_against: ["ExampleBot's thread replies on #2189", "#2188 merged"], link: pull(2189),
};
const raise = (d, env = {}) => spawnSync(process.execPath, [ab, "raise", JSON.stringify(d)],
  { encoding: "utf8", env: { ...process.env, FAKE_GH_LIST: "[]", FAKE_GH_MERGED: "2188", ...env } });
const empty = () => {
  const b = JSON.parse(saved.split(A)[1].split(Z)[0]);
  b.decisions = [];
  writeFileSync(file, saved.split(A)[0] + A + "\n" + JSON.stringify(b, null, 2) + "\n" + Z + saved.split(Z)[1]);
};
try {
  empty();
  const r = raise(card);
  assert.equal(r.status, 0, r.stderr);
  // Still exit 4: a reworded card on the same open subject PR...
  const dup = raise({ ...card, id: "pr2189-resolve-threads-again-1210", title: "Your two review threads hold the payroll PR #2189" });
  assert.equal(dup.status, 4, dup.stderr);
  assert.match(dup.stderr, /duplicate of open_card pr2189-resolve-ethan-threads-1210 \(same ask\)/);
  // ...the same id once answered...
  assert.equal(spawnSync(process.execPath, [ab, "answer", card.id, "resolve", "--by", "chat"], { encoding: "utf8" }).status, 0);
  const again = raise(card);
  assert.equal(again.status, 4, again.stderr);
  assert.match(again.stderr, /already answered/);
  empty();
  // BD-12: a merged subject PR, or a merged PR named in blocks (as a URL or as "rows-backend #2188"), raises.
  const subject = raise(card, { FAKE_GH_MERGED: "2189" });
  assert.equal(subject.status, 0, subject.stderr);
  for (const blocks of ["Merge of " + pull(2188), "Merge of rows-backend #2188"]) {
    const shipped = raise({ ...card, blocks });
    assert.equal(shipped.status, 0, blocks + ": " + shipped.stderr);
  }
} finally {
  writeFileSync(file, saved);
}
JS

# Law be (Ethan via Six, Dec 10 2026 8:57 PM ET, "Idk why you needed to ask me this"): a card asking Ethan about review threads on a
# PR whose open threads are all signed by a fleet bot is refused (exit 4) and names the owning bot; any hand-written thread keeps it.
t 0 "law be: fleet-signed threads refuse the card, name the owner, allow hand-written ones" node - "$AB" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const [ab] = process.argv.slice(2);
const file = process.env.AB_FILE, saved = readFileSync(file, "utf8");
const [A, Z] = ["/* BOARD-JSON-START */", "/* BOARD-JSON-END */"];
const repoUrl = (repo, n) => "https://github.com/ROWSHR/" + repo + "/pull/" + n;
const card = (repo = "rows-backend", n = 2301) => ({
  id: "be-threads-" + repo + "-" + n, title: "Resolve the review threads on " + n,
  context: "Cally and Simon left review threads on the payroll PR " + repoUrl(repo, n) + " and the code now answers each of them. Those threads are the only thing holding the merge.",
  question: "May the owner resolve the review threads on " + repo + " #" + n + "?",
  what_happens_after: "Yes: the owner resolves them and the PR goes on to merge.",
  options: [{ id: "yes", label: "Resolve them" }, { id: "no", label: "Leave them open" }],
  blocking: false, checked_against: ["review threads on #" + n], link: repoUrl(repo, n),
});
const CALLY = "this asserts nothing about the 422.\n\n— Cally, Ethan's QA bot";
const SIMON = "Fixed in 1a2b3c4. (posted by Simon, Ethan's payroll bot)";
const HAND = "this file differs from #2188.. keep one copy, the one in #2188";
const thread = (author, body, i = 0) => ({ id: "PRRT_" + i, isResolved: false, comments: { nodes: [{ author: { login: author }, body }] } });
const gql = (threads, extra = {}) => JSON.stringify({ data: { repository: { pullRequest: { state: "OPEN", baseRefName: "dev", labels: { nodes: [] }, reviewThreads: { nodes: threads }, ...extra } } } });
const raise = (d, env = {}) => spawnSync(process.execPath, [ab, "raise", JSON.stringify(d)], { encoding: "utf8", env: { ...process.env, FAKE_GH_LIST: "[]", ...env } });
const empty = () => {
  const b = JSON.parse(saved.split(A)[1].split(Z)[0]);
  b.decisions = [];
  writeFileSync(file, saved.split(A)[0] + A + "\n" + JSON.stringify(b, null, 2) + "\n" + Z + saved.split(Z)[1]);
};
try {
  const fleet = [thread("zedatrix", CALLY, 1), thread("zedatrix", SIMON, 2)];
  empty();
  // Denied: every open thread is fleet-signed. Core repo: Tyrol.
  let r = raise(card(), { FAKE_GH_THREADS: gql(fleet) });
  assert.equal(r.status, 4, r.stderr);
  assert.match(r.stderr, /law be/); assert.match(r.stderr, /Tyrol owns rows-backend#2301/);
  assert.match(r.stderr, /Cally and Simon/); assert.match(r.stderr, /resolves the threads/); assert.match(r.stderr, /merges under the normal gate/);
  assert.equal(JSON.parse(readFileSync(file, "utf8").split(A)[1].split(Z)[0]).decisions.length, 0, "board untouched");
  // The owner follows the base and the repo.
  r = raise(card(), { FAKE_GH_THREADS: gql(fleet, { baseRefName: "payroll" }) });
  assert.equal(r.status, 4); assert.match(r.stderr, /Simon owns rows-backend#2301/);
  r = raise(card(), { FAKE_GH_THREADS: gql(fleet, { labels: { nodes: [{ name: "Payroll" }] } }) });
  assert.equal(r.status, 4); assert.match(r.stderr, /Simon owns/);
  r = raise(card("rows-admin", 12), { FAKE_GH_THREADS: gql(fleet) });
  assert.equal(r.status, 4); assert.match(r.stderr, /Leoben owns rows-admin#12/);
  // Resolved threads do not count: one open fleet thread among resolved hand-written ones still denies; none open allows.
  const resolvedHand = { ...thread("zedatrix", HAND, 3), isResolved: true };
  r = raise(card(), { FAKE_GH_THREADS: gql([resolvedHand, fleet[0]]) });
  assert.equal(r.status, 4, r.stderr);
  r = raise(card(), { FAKE_GH_THREADS: gql([resolvedHand]) });
  assert.equal(r.status, 0, r.stderr);
  // Allowed: a hand-written zedatrix thread (Ethan, no signature), example-user-4, any other human, or a fleet signature on another login.
  for (const open of [[thread("zedatrix", HAND)], [fleet[0], thread("zedatrix", HAND, 9)], [fleet[0], thread("example-user-4", "nit: rename this")],
                      [thread("example-user-1", CALLY)], [thread("zedatrix", "posted by Simon, Ethan's payroll bot, thanks")]]) {
    empty();
    r = raise(card(), { FAKE_GH_THREADS: gql(open) });
    assert.equal(r.status, 0, JSON.stringify(open) + r.stderr);
  }
  // Allowed: the card is not about threads, the PR is closed, or the threads cannot be read.
  empty();
  r = raise({ ...card(), title: "Rename the payroll export", question: "Rename the payroll export columns?", context: "The export names three columns in a way the payroll team dislikes, so someone has to choose the new names." },
            { FAKE_GH_THREADS: gql(fleet) });
  assert.equal(r.status, 0, r.stderr);
  empty();
  r = raise(card(), { FAKE_GH_THREADS: gql(fleet, { state: "MERGED" }) });
  assert.equal(r.status, 0, r.stderr);
  empty();
  r = raise(card(), { FAKE_GH_GRAPHQL_FAIL: "1" });
  assert.equal(r.status, 0, r.stderr);
} finally {
  writeFileSync(file, saved);
}
JS

# Dec 11 false positive: integrations-1211-kenneth-indeed-source-names (the 9:00 AM reminder re-raise) was refused as covered by
# integrations-1210-kenneth-indeed-source-names, which Ethan had answered "Remind me later". A snooze parks the ask, so the
# re-raise is allowed; every real answer still covers it.
t 0 "replay: a Remind me later answer does not cover the reminder re-raise; real answers and open cards still do (1211)" node - "$AB" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const [ab] = process.argv.slice(2);
const file = process.env.AB_FILE, saved = readFileSync(file, "utf8");
const [A, Z] = ["/* BOARD-JSON-START */", "/* BOARD-JSON-END */"];
const link = "https://linear.app/rows/issue/ROWS-2574";
const ask = {
  title: "Ask Kenneth about Indeed source names", link, card_ref: link,
  context: "Reminder you asked for on Dec 9: from the Dec 8 Integrations Pod grooming, you wanted to ask Kenneth whether one Indeed account can carry several source names across companies. The org level Indeed design, tracked in the Indeed sourceName matching ticket ROWS-2574, allows only one source name per organization and may need rethinking.",
  question: "Have you asked Kenneth whether one Indeed account can carry several source names?",
  what_happens_after: "Six keeps this reminder open until you mark it done. If you want, Six drafts the note to Kenneth for you to send yourself; nothing goes out without you.",
  options: [{ id: "asked", label: "I asked him" }, { id: "draft", label: "Draft the note to Kenneth" }, { id: "later", label: "Remind me later" }],
  blocking: false, priority: "medium",
};
const old = { ...ask, id: "integrations-1210-kenneth-indeed-source-names", checked_against: ["integrations-1208-kenneth-indeed-source-names"],
  created_at: "2026-12-10T14:04:51.748Z", updated_at: "2026-12-10T15:21:51.476Z" };
const reraise = { ...ask, id: "integrations-1211-kenneth-indeed-source-names", checked_against: ["ROWS-2574"] };
const seed = (answer) => {
  const b = JSON.parse(saved.split(A)[1].split(Z)[0]);
  b.decisions = [{ ...old, answer: { answer: answer.answer, answer_label: answer.label, answered_by: "app", answered_at: "2026-12-10T15:21:40.899Z" } }];
  writeFileSync(file, saved.split(A)[0] + A + "\n" + JSON.stringify(b, null, 2) + "\n" + Z + saved.split(Z)[1]);
};
const raise = (d) => spawnSync(process.execPath, [ab, "raise", JSON.stringify(d)], { encoding: "utf8", env: { ...process.env, FAKE_GH_LIST: "[]" } });
try {
  // The real answer: option "later", label "Remind me later".
  seed({ answer: "later", label: "Remind me later" });
  const r = raise(reraise);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(readFileSync(file, "utf8").split(A)[1].split(Z)[0]).decisions.some(({ id }) => id === reraise.id));
  // The re-raise is open now, so a third copy is refused as a duplicate of it, not of the snoozed card.
  const dup = raise({ ...reraise, id: "integrations-1211-kenneth-indeed-source-names-again" });
  assert.equal(dup.status, 4, dup.stderr);
  assert.match(dup.stderr, /duplicate of open_card integrations-1211-kenneth-indeed-source-names \(same ask\)/);
  assert.doesNotMatch(dup.stderr, /Remind me later/);
  // Other reminder wording (typed answers included) parks the ask the same way.
  for (const label of ["Remind me tomorrow", "Remind me later.", "  remind me about this after shobbos", "Snooze until Monday", "Snooze", "Ask me later", "Ask me again tomorrow", "Later"]) {
    seed({ answer: "custom", label });
    const s = raise(reraise);
    assert.equal(s.status, 0, label + ": " + s.stderr);
  }
  // Real decisions still cover the re-raise, including ones that only mention waiting or later.
  for (const label of ["I asked him", "Draft the note to Kenneth", "No, wait until Q2", "Ship later", "Later, after review", "Not now", "Defer for now",
    "Don't remind me", "I will remind Kenneth myself", "i'll review this later when i check emails"]) {
    seed({ answer: "custom", label });
    const s = raise(reraise);
    assert.equal(s.status, 4, label + ": " + s.stderr);
    assert.match(s.stderr, new RegExp("duplicate of answered_card integrations-1210-kenneth-indeed-source-names \\(same ask, answered: " + label.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), label);
  }
} finally {
  writeFileSync(file, saved);
}
JS

# Dec 14 2026: ab raise refused payroll-gh-edits-2058-2489-1214 with "PR .../rows-backend/pull/2058 is MERGED". The card linked BE #2489, named
# FE #2058 by URL and wrote it bare in blocks; the bare number took the link's repo. Every PR lookup is keyed on owner/repo/number.
cat > "$T/gh-repo" <<'GH'
#!/bin/bash
# fake gh keyed on repo AND number: only the PR in FAKE_MERGED_REPO_PR ("2058 ROWSHR/rows-backend") is merged; every view is logged
[[ $1 == pr ]] || exit 2
case "$2" in
  view) echo "$3 $5" >> "$FAKE_GH_LOG"
    if [[ "$3 $5" == "$FAKE_MERGED_REPO_PR" ]]; then echo '{"state":"MERGED","mergedAt":"2026-12-04T23:21:07Z"}'; else echo '{"state":"OPEN"}'; fi ;;
  list) echo '[]' ;;
  *) exit 2 ;;
esac
GH
chmod +x "$T/gh-repo"
t 0 "bare #N takes the repo of the PR URL the card names (fe2058 case)" node - "$AB" "$D" "$T" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { writeFileSync, readFileSync } = require("node:fs");
const [ab, payload, T] = process.argv.slice(2);
const FE = "https://github.com/ROWSHR/rows-frontend/pull/2058", BE = "https://github.com/ROWSHR/rows-backend/pull/2489";
const log = T + "/gh-repo.log";
function raise(fields, merged) {
  writeFileSync(log, "");
  const card = { ...JSON.parse(payload), ...fields };
  const r = spawnSync("node", [ab, "raise", JSON.stringify(card)], { encoding: "utf8",
    env: { ...process.env, AB_GH: T + "/gh-repo", FAKE_GH_LOG: log, FAKE_MERGED_REPO_PR: merged } });
  return { ...r, lookups: readFileSync(log, "utf8").split("\n").filter(Boolean) };
}
const fe = { id: "fe2058-be2489-edits", title: "Payroll GitHub edits on two PRs", link: BE, blocking: true, blocks: "#2058 and #2489",
  context: "Frontend PR " + FE + " and backend PR " + BE + " need the same edit.", question: "Approve the GitHub edits on both payroll PRs?" };
// Fail first: rows-backend #2058 is merged, rows-frontend #2058 is open. The card must be raised, and rows-backend #2058 never read.
let r = raise(fe, "2058 ROWSHR/rows-backend");
assert.equal(r.status, 0, r.stderr);
assert.deepEqual(r.lookups.sort(), ["2058 ROWSHR/rows-frontend", "2489 ROWSHR/rows-backend"]);
// The real merged frontend PR is read in rows-frontend; since BD-12 its merged state covers nothing, only the open card above does.
r = raise({ ...fe, id: "fe2058-be2489-edits-b", title: "Payroll GitHub edits, second pass", question: "Approve the edits on both payroll PRs now?" }, "2058 ROWSHR/rows-frontend");
assert.equal(r.status, 4, r.stderr);
assert.match(r.stderr, /^ab: refusing: fe2058-be2489-edits-b is a duplicate of open_card fe2058-be2489-edits \(same ask\)\n$/);
assert.deepEqual(r.lookups.sort(), ["2058 ROWSHR/rows-frontend", "2489 ROWSHR/rows-backend"]);
// A bare number no URL names still takes the link's repo.
r = raise({ ...fe, id: "bare-2490", title: "Unrelated payroll rounding", question: "Round payroll totals down?", context: "Rounding on the payroll review page changed after the last release.", blocks: "#2490" }, "");
assert.equal(r.status, 0, r.stderr);
assert.deepEqual(r.lookups.sort(), ["2489 ROWSHR/rows-backend", "2490 ROWSHR/rows-backend"]);
JS
# BD-12 (Dec 14 2026): ab raise refused pbj-codes-master-hotfix-1214, a follow-up on merged rows-backend #2485, as "already covered".
# A merged or closed PR never covers a new card at raise (raiseDuplicates); lint still reports a card whose subject PR shipped (staleCards).
cat > "$T/gh-bd12" <<'GH'
#!/bin/bash
# fake gh: #2485 and #2082 are merged, every other PR is open; list prints FAKE_GH_LIST, or fails when FAKE_LIST_FAIL is set
[[ $1 == pr ]] || exit 2
case "$2" in
  view) case "$3" in
      2485) echo '{"state":"MERGED","mergedAt":"2026-12-14T20:58:43Z"}' ;;
      2082) echo '{"state":"MERGED","mergedAt":"2026-12-01T20:43:14Z"}' ;;
      *) echo '{"state":"OPEN"}' ;;
    esac ;;
  list) if [[ -n ${FAKE_LIST_FAIL:-} ]]; then echo "fixture: list failed for $4" >&2; exit 1; fi; printf '%s\n' "${FAKE_GH_LIST:-[]}" ;;
  *) exit 2 ;;
esac
GH
chmod +x "$T/gh-bd12"
cat > "$T/bd12.js" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync, appendFileSync, existsSync } = require("node:fs");
const path = require("node:path");
const [ab, gh, proof] = process.argv.slice(2);
const file = process.env.AB_FILE, saved = readFileSync(file, "utf8");
const [A, Z] = ["/* BOARD-JSON-START */", "/* BOARD-JSON-END */"];
const LOG = path.join(path.dirname(file), "..", "..", ".ab-log.jsonl");
const be = (n) => "https://github.com/ROWSHR/rows-backend/pull/" + n;
const shipped = JSON.stringify([
  { number: 2485, title: "HotFix! ROWS-6071: Align PBJ codes with the CMS job title list (release-v0.1.14)", state: "MERGED", createdAt: "2026-12-14T20:00:00Z", mergedAt: "2026-12-14T20:58:43Z", url: be(2485) },
  { number: 2082, title: "ROWS-6071: Align PBJ codes with the CMS job title list", state: "MERGED", createdAt: "2026-11-30T00:00:00Z", mergedAt: "2026-12-01T20:43:14Z", url: be(2082) },
]);
// The real card, board.ts pbj-codes-master-hotfix-1214, without its answer and stamps.
const real = {
  id: "pbj-codes-master-hotfix-1214", title: "PBJ codes hotfix has no master PR",
  context: "The PBJ codes hotfix that aligns with the CMS job title list went to release, but its master pick was skipped because it conflicts. It depends on the PBJ list stable ordering fix, which reached release through the cut but is not on master.",
  question: "How should the PBJ codes fix reach master?",
  what_happens_after: "Option 1: ExampleBot opens one master hotfix with two exact cherry-picks in dev order, ordering fix first, and links all PRs on the ticket. Option 2: nothing is pushed; both reach master with the release-v0.1.14 cut.",
  options: [{ id: "two-picks", label: "Master hotfix now with both cherry-picks" }, { id: "wait-cut", label: "Wait for the release cut to carry both" }],
  blocking: true, blocks: "Master hotfix for the PBJ codes fix (ROWS-6071)",
  checked_against: ["ExampleBot 4:14 PM search and dry run", "Hotfix and Release Branch Process doc", "Ethan 12:06 PM no master push without his go"],
  link: "https://linear.app/rows/issue/ROWS-6071", card_ref: "https://linear.app/rows/issue/ROWS-6071",
};
const ticket = {
  ...real, id: "bd12-p4-export", title: "Payroll export column names", link: "https://linear.app/rows/issue/ROWS-7001", card_ref: undefined,
  context: "The payroll export names three columns in a way the payroll team dislikes, so the new column names need a call before the export ships.",
  question: "Which column names should the payroll export use for ROWS-7001?", blocking: false, blocks: undefined,
};
const openList = JSON.stringify([{ number: 2600, title: "ROWS-7001: Payroll export column names", state: "OPEN", createdAt: "2026-12-14T15:00:00Z", url: be(2600) }]);
const seed = (decisions) => {
  const b = JSON.parse(saved.split(A)[1].split(Z)[0]);
  b.decisions = decisions;
  writeFileSync(file, saved.split(A)[0] + A + "\n" + JSON.stringify(b, null, 2) + "\n" + Z + saved.split(Z)[1]);
};
const onBoard = (id) => JSON.parse(readFileSync(file, "utf8").split(A)[1].split(Z)[0]).decisions.some((d) => d.id === id);
const run = (args, env = {}) => spawnSync(process.execPath, [ab, ...args], { encoding: "utf8", env: { ...process.env, AB_GH: gh, FAKE_GH_LIST: shipped, ...env } });
const raise = (d, env) => run(["raise", JSON.stringify(d)], env);
const logLines = () => existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const show = (label, r) => { if (process.env.BD12_LOG) appendFileSync(process.env.BD12_LOG, label + " exit " + r.status + ": " + (r.stderr.trim() || (r.stdout.trim().slice(0, 160) || "(no output)")) + "\n"); };
try {
  seed([]);
  if (proof === "P1") {
    // link and card_ref on merged #2485: the follow-up is raised, not covered by the PR it follows up.
    const r = raise({ ...real, link: be(2485), card_ref: be(2485) });
    show("P1", r);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(onBoard(real.id));
  } else if (proof === "P2") {
    // Linear link kept, merged #2082 named in the context: a merged PR sharing ROWS-6071 does not cover it.
    const r = raise({ ...real, context: real.context + " Dev fix: " + be(2082) + "." });
    show("P2", r);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(onBoard(real.id));
  } else if (proof === "P3") {
    const a = { ...real, id: "bd12-p3-a", link: be(2500), card_ref: be(2500) };
    const none = { FAKE_GH_LIST: "[]" };
    assert.equal(raise(a, none).status, 0);
    const r = raise({ ...a, id: "bd12-p3-b" }, none);
    show("P3", r);
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /refusing: bd12-p3-b is a duplicate of open_card bd12-p3-a \(same ask\)/);
    assert.ok(!onBoard("bd12-p3-b"));
  } else if (proof === "P4") {
    // No subject PR, the ask names ROWS-7001, an open PR carries it; the repo is named in the text.
    const r = raise({ ...ticket, context: ticket.context + " Repo: ROWSHR/rows-backend." }, { FAKE_GH_LIST: openList });
    show("P4", r);
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /duplicate of open_pr https:\/\/github\.com\/ROWSHR\/rows-backend\/pull\/2600 \(names ticket ROWS-7001\)/);
    const last = logLines().filter((l) => l.op === "refuse").pop();
    assert.deepEqual(last && { id: last.id, exit: last.exit, covered_by: last.covered_by },
      { id: ticket.id, exit: 4, covered_by: [{ kind: "open_pr", ref: be(2600), rule: "names ticket ROWS-7001" }] });
  } else if (proof === "P4-norepo") {
    // Same card, no repo named (Linear link only): both rows-backend and rows-frontend are scanned.
    const r = raise(ticket, { FAKE_GH_LIST: openList });
    show("P4-norepo", r);
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /duplicate of open_pr .*pull\/2600 \(names ticket ROWS-7001\)/);
  } else if (proof === "P4-unreadable") {
    // A repo that cannot be read lets the raise through and logs why; it never exits 4.
    const r = raise(ticket, { FAKE_GH_LIST: openList, FAKE_LIST_FAIL: "1" });
    show("P4-unreadable", r);
    assert.equal(r.status, 0, r.stderr);
    const skips = logLines().filter((l) => l.op === "raise_scan_skip" && l.id === ticket.id).map((l) => l.repo).sort();
    assert.deepEqual(skips, ["rows-backend", "rows-frontend"]);
  } else if (proof === "P5") {
    // lint still drops a shipped card: an open card created before its subject PR merged is stale.
    seed([{ ...real, id: "bd12-p5", link: be(2485), card_ref: be(2485), priority: "high", created_at: "2026-12-14T20:00:00.000Z", updated_at: "2026-12-14T20:00:00.000Z" }]);
    const r = run(["lint"]);
    show("P5", { ...r, stderr: r.stdout.replace(/\s+/g, " ") });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const stale = JSON.parse(r.stdout).stale.find((s) => s.id === "bd12-p5");
    assert.ok(stale && stale.covered_by.some((c) => /pull\/2485 is MERGED/.test(c)), r.stdout);
  } else throw new Error("unknown proof " + proof);
} finally {
  writeFileSync(file, saved);
}
JS
for p in P1 P2 P3 P4 P4-norepo P4-unreadable P5; do t 0 "BD-12 $p" node "$T/bd12.js" "$AB" "$T/gh-bd12" "$p"; done
# BD-12 grep law: the raise path reads no terminal PR state.
RAISE_PATH=$(awk '/^function (prScope|raiseDuplicates|cardCoverage)\(/,/^}/; /^if \(cmd === "raise"/,/^} else if/' "$AB")
t 0 "BD-12 grep: the raise path (prScope, raiseDuplicates, cardCoverage, raise) never names MERGED, CLOSED, mergedAt or closedAt" bash -c '
grep -q "^function raiseDuplicates(" <<<"$1" || { echo "raiseDuplicates not found in ab.mjs"; exit 1; }
hits=$(grep -nE "MERGED|CLOSED|mergedAt|closedAt" <<<"$1")
[ -z "$hits" ] || { echo "$hits"; echo "raiseDuplicates must not read merged or closed PR state: terminal PR state belongs in staleCards (lint)"; exit 1; }' _ "$RAISE_PATH"
# Dec 14 2026: ab glance died with "SyntaxError: Unexpected end of JSON input" on empty stdin. It now exits 2 and names the reason.
t 2 "glance with empty stdin exits 2"        bash -c "printf '' | node '$AB' glance"
t 0 "  ...says stdin is empty, no stack"      bash -c "out=\$(printf '  \n' | node '$AB' glance 2>&1); echo \"\$out\" | grep -q 'ab: glance: stdin is empty' && ! echo \"\$out\" | grep -q 'SyntaxError\\|    at '"
t 2 "glance with truncated JSON exits 2"     bash -c "printf '{\"waiting\":[{\"title\":' | node '$AB' glance"
t 0 "  ...says invalid JSON and the size"     bash -c "printf '{\"waiting\":[' | node '$AB' glance 2>&1 | grep -q 'ab: glance: stdin is not valid JSON (.*; 12 bytes read'"
t 2 "backfill-titles with empty stdin exits 2" bash -c "printf '' | node '$AB' backfill-titles"


t 0 "cards linking to different PRs are never duplicates; a same-PR re-raise still exits 4 (be1833 vs be1764)" node - "$AB" <<'JS'
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const [ab] = process.argv.slice(2);
const file = process.env.AB_FILE, saved = readFileSync(file, "utf8");
const [A, Z] = ["/* BOARD-JSON-START */", "/* BOARD-JSON-END */"];
const pull = (n) => "https://github.com/ROWSHR/rows-backend/pull/" + n;
// Dec 14 2026: be1833-r15-judy-guardrails-1214 was refused as a duplicate of open card be1764-r15-additive-1214.
// The asks matched (jaccard >= 0.6) but each card links a different PR, so they are different decisions.
const r15 = (n, kind, id) => ({
  id, title: "R15 ruling on rows-backend #" + n + ": " + kind + " change?",
  context: "Rule R15 needs a ruling on rows-backend #" + n + " before it can merge into dev.",
  question: "Does rows-backend #" + n + " pass R15 as a " + kind + " change, or does #" + n + " need Ethan's words?",
  what_happens_after: "Pass: the PR merges under the normal gate. Hold: it waits for Ethan.",
  options: [{ id: "pass", label: "Pass R15" }, { id: "hold", label: "Hold" }],
  blocking: false, checked_against: ["rows-backend #" + n], link: pull(n),
});
const raise = (d) => spawnSync(process.execPath, [ab, "raise", JSON.stringify(d)], { encoding: "utf8", env: { ...process.env, FAKE_GH_LIST: "[]" } });
const b = JSON.parse(saved.split(A)[1].split(Z)[0]);
b.decisions = [];
writeFileSync(file, saved.split(A)[0] + A + "\n" + JSON.stringify(b, null, 2) + "\n" + Z + saved.split(Z)[1]);
try {
  const first = raise(r15(1764, "additive", "be1764-r15-additive-1214"));
  assert.equal(first.status, 0, first.stderr);
  const other = raise(r15(1833, "guardrails", "be1833-r15-judy-guardrails-1214"));
  assert.equal(other.status, 0, "different PR must not be a duplicate: " + other.stderr);
  const again = raise({ ...r15(1764, "additive", "be1764-r15-additive-again-1214"), title: "R15 ruling for rows-backend #1764: additive change?" });
  assert.equal(again.status, 4, again.stderr);
  assert.match(again.stderr, /duplicate of open_card be1764-r15-additive-1214 \(same ask\)/);
} finally {
  writeFileSync(file, saved);
}
JS

# Lock: a tracked hotfix project's list (app/src/data/brachie-hotfixes.ts) is in a file no ab command owns, so glance and
# every project refresh leave it alone. Without the lock means the same list stored in a refresh-owned file (CRM markers).
# The PR numbers and ticket ids come from the file itself, so the check holds for whatever it lists.
L="$T/lock/app/src/data"; mkdir -p "$L"
DATA="$(dirname "$0")/../app/src/data"
for f in board.ts payroll.ts payroll-testable.ts documents.ts documents-testable.ts crm.ts todos.ts brachie-hotfixes.ts; do cp "$DATA/$f" "$L/$f"; done
cp "$L/brachie-hotfixes.ts" "$T/lock/brachie.before"; cp "$L/crm.ts" "$T/lock/crm.before"
lab() { env AB_FILE="$L/board.ts" AB_PAYROLL_FILE="$L/payroll.ts" AB_TESTABLE_FILE="$L/payroll-testable.ts" AB_PATH_FILE="$L/payroll-path.json" \
  AB_DOCUMENTS_FILE="$L/documents.ts" AB_DOCUMENTS_TESTABLE_FILE="$L/documents-testable.ts" AB_CRM_FILE="$L/crm.ts" AB_TODOS_FILE="$L/todos.ts" \
  AB_EVENTS_FILE="$T/lock/events.jsonl" node "$AB" "$@"; }
BR_PRS=$(grep -o 'number: [0-9]*' "$T/lock/brachie.before" | cut -d' ' -f2)
BR_TICKETS=$(grep -o 'id: "[A-Z][A-Z0-9]*-[0-9]*"' "$T/lock/brachie.before" | cut -d'"' -f2)
brachie_kept() { cmp -s "$1" "$2" && [ -n "$BR_PRS" ] && [ -n "$BR_TICKETS" ] || return 1; for id in $BR_PRS $BR_TICKETS; do grep -q "$id" "$1" || return 1; done; }
t 0 "lock: brachie-hotfixes.ts lists at least one PR and one ticket" brachie_kept "$L/brachie-hotfixes.ts" "$T/lock/brachie.before"
t 0 "lock: glance writes board.ts"                lab glance <<< '{"waiting":[],"tickets":[]}'
t 0 "lock: payroll-refresh writes payroll.ts"      lab payroll-refresh "$PSEED"
t 0 "lock: payroll-testable writes its file"       lab payroll-testable "$TFIX"
t 0 "lock: documents-refresh writes documents.ts"  lab documents-refresh "$DFIX"
t 0 "lock: documents-testable writes its file"     lab documents-testable "$DFIRST"
t 0 "lock: crm-refresh writes crm.ts"              lab crm-refresh "$CRM_FIX"
t 0 "lock: todo-add writes todos.ts"               lab todo-add '{"name":"Lock check"}'
t 1 "  ...the writes landed (crm.ts changed)"      cmp -s "$L/crm.ts" "$T/lock/crm.before"
t 0 "lock: brachie-hotfixes.ts unchanged after glance and every refresh" brachie_kept "$L/brachie-hotfixes.ts" "$T/lock/brachie.before"
U="$T/lock/unlocked.ts"
printf 'export const brachie =\n/* CRM-JSON-START */\n{"prs":[%s],"tickets":[%s]}\n/* CRM-JSON-END */;\n' \
  "$(printf '%s\n' $BR_PRS | paste -sd, -)" "$(printf '"%s"\n' $BR_TICKETS | paste -sd, -)" > "$U"
cp "$U" "$T/lock/unlocked.before"
t 0 "without the lock: the same check passes before a refresh" brachie_kept "$U" "$T/lock/unlocked.before"
t 0 "without the lock: crm-refresh on the list's file"         env AB_CRM_FILE="$U" node "$AB" crm-refresh "$CRM_FIX"
t 1 "without the lock: the check catches the rewritten list"   brachie_kept "$U" "$T/lock/unlocked.before"

# Replay the real Nov 10 miss: board as it was at 12:44 PM ET, before the Sentry card reached it.
PAST="${PAST:-$HOME/action-board/backups/board.ts.20261110-124417.bak}"
if [ -f "$PAST" ]; then cp "$PAST" "$AB_FILE"
  t 1 "replay: Sentry chat card missing from board is caught" node "$AB" check --chat example-wrapup-0001
  bash -c "node '$AB' check --chat example-wrapup-0001 | grep -q 'example-wrapup-0001 is NOT on the board'" && { pass=$((pass+1)); echo "PASS replay names the fix"; } || { fail=$((fail+1)); echo "FAIL replay message"; }
fi
echo "passed $pass failed $fail"; rm -rf "$T"; [ $fail = 0 ]
