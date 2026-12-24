import assert from 'node:assert/strict';
import { inPicture, mistake, toDraw, toKeep } from '../../src/services/diagramText.ts';

const flow = (line: string) => toKeep(`flowchart TD\n${line}`).split('\n')[1];
assert.equal(flow('B -->|Calls Sam (on call)| C[Sam]'), 'B -->|"Calls Sam (on call)"| C["Sam"]');
assert.equal(flow('  A[Stop (now)] --> B{Over 5 bar (max. 6)?}'), '  A["Stop (now)"] --> B{"Over 5 bar (max. 6)?"}');
assert.equal(flow('A([Start]) --> B((One)) & C[[Two (2)]]'), 'A(["Start"]) --> B(("One")) & C[["Two (2)"]]');
assert.equal(flow('A(Press [OK]) --> B[("Files")]'), 'A("Press [OK]") --> B[("Files")]');
assert.equal(flow('A[this |or| that] --> B'), 'A["this |or| that"] --> B');
assert.equal(flow('A["Fine"] --> B'), 'A["Fine"] --> B', 'what is right stays');
assert.equal(flow('A["`**bold**`"] --> B'), 'A["`**bold**`"] --> B');
assert.equal(flow('A[Say "go"]:::hot'), 'A["Say #quot;go#quot;"]:::hot');
assert.equal(flow('A["Call "Service""]'), 'A["Call #quot;Service#quot;"]');
assert.equal(flow('A["this" or "that"]'), 'A["#quot;this#quot; or #quot;that#quot;"]');
assert.equal(flow('A -- if it leaks (oil) --> B'), 'A -- "if it leaks (oil)" --> B');
assert.equal(flow('A -- >5 bar (max 6) --> B[x]'), 'A -- ">5 bar (max 6)" --> B["x"]', 'a sign at the start stays');
assert.equal(flow('A -. -5 to 0 .-> B'), 'A -. "-5 to 0" .-> B');
assert.equal(flow('A -- no --> B -- >50% and <=5 bar --> C'), 'A -- "no" --> B -- ">50% and <=5 bar" --> C');
assert.equal(flow('A --- B --> C'), 'A --- B --> C');
assert.equal(flow('classDef hot fill:#f00(1)'), 'classDef hot fill:#f00(1)');

// No sign that Mermaid would drop is left in the words, and all come back.
const drawn = toDraw('flowchart TD\nA[Over > 5 bar #2] -->|"say #quot;go#quot;; now"| B["one<br/>two"]').split('\n')[1];
assert.ok(!/ > |#|;/.test(drawn), drawn);
assert.equal(inPicture(drawn), 'A["Over > 5 bar #2"] -->|"say "go"; now"| B["one<br>two"]');

const mind = (line: string) => toKeep(`mindmap\n  root((Oil))\n    ${line}`).split('\n')[2].trim();
assert.equal(mind('Floor only (never higher)'), 'n2["Floor only (never higher)"]', 'no words are lost');
assert.equal(mind('(On call) Sam'), 'n2["(On call) Sam"]');
assert.equal(mind('a1["Keep (dry)"]'), 'a1["Keep (dry)"]');
assert.equal(mind('b(Round)'), 'b("Round")');
for (const right of ['Dry and cool', '::icon(fa fa-book)']) assert.equal(mind(right), right);

assert.equal(toKeep('timeline\n  "May" : "Go"'), 'timeline\n  May : Go');
const talk = (line: string) => toDraw(`sequenceDiagram\n${line}`).split('\n')[1];
assert.equal(inPicture(talk('A->>B: stop; call #2')), 'A->>B: stop; call #2');
assert.ok(!/[;#]/.test(talk('A->>B: stop; call #2')) && talk('A->>B: x').startsWith('A->>B: '));
assert.equal(talk('Note over A,B,C: all of them'), 'Note over A,C: all of them');
assert.equal(mistake('timeline\n  title A\n  January : Go'), null);
assert.equal(mistake('timeline TD\n  January : Go'), null);
assert.match(mistake('timeline TD --> "Go";') ?? '', /line 1/);
assert.match(mistake('timeline\n  a[1/2025 - Go];') ?? '', /line 2/);
assert.equal(mistake('flowchart TD\n  A --> B'), null);
assert.equal(toDraw('pie\n "a" : 5'), 'pie\n "a" : 5', 'the other kinds are left alone');
console.log('diagram: ok');
