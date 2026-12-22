'use strict';
// One small source of each Mermaid diagram type the chat panel may meet (the tiny build may not draw all of them: see diagram-types.test.js).
const SAMPLES = Object.freeze({
  flowchart: 'flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|yes| C[Go]\n  B -->|no| D[Wait]\n  subgraph S[Group]\n    C --> E[Done]\n  end',
  sequence: 'sequenceDiagram\n  participant A as Panel\n  participant B as CLI\n  A->>B: paste\n  B-->>A: transcript\n  Note over A,B: done\n  loop retry\n    A->>B: ping\n  end',
  class: 'classDiagram\n  class Animal {\n    +String name\n    +eat()\n  }\n  class Dog\n  Animal <|-- Dog',
  state: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy: start\n  Busy --> Idle: stop\n  Busy --> [*]',
  er: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE : contains\n  CUSTOMER {\n    string name\n  }',
  gantt: 'gantt\n  title Release plan\n  dateFormat YYYY-MM-DD\n  axisFormat %d\n  todayMarker on\n  section Build\n  Design :done, d1, 2026-01-01, 5d\n  Code :active, c1, after d1, 6d\n  Ship :crit, s1, after c1, 3d\n  Launch :milestone, m1, after s1, 0d\n  section QA\n  Test :t1, after c1, 4d',
  pie: 'pie title Pets\n  "Dogs" : 40\n  "Cats" : 30\n  "Fish" : 20',
  journey: 'journey\n  title Day\n  section Work\n    Code: 5: Me\n    Review: 3: Me, Team\n  section Home\n    Rest: 4: Me',
  mindmap: 'mindmap\n  root((Plan))\n    Build\n      Code\n    Ship',
  timeline: 'timeline\n  title History\n  2024 : Start\n  2025 : Grow : Scale\n  2026 : Ship',
  gitGraph: 'gitGraph\n  commit\n  branch dev\n  checkout dev\n  commit\n  checkout main\n  merge dev\n  commit',
  quadrant: 'quadrantChart\n  title Reach\n  x-axis Low --> High\n  y-axis Low --> High\n  quadrant-1 Expand\n  quadrant-2 Promote\n  quadrant-3 Re-evaluate\n  quadrant-4 Improve\n  Campaign A: [0.3, 0.6]\n  Campaign B: [0.7, 0.2]',
  xychart: 'xychart-beta\n  title "Sales"\n  x-axis [jan, feb, mar]\n  y-axis "Revenue" 0 --> 100\n  bar [20, 50, 80]\n  line [30, 40, 70]',
  sankey: 'sankey-beta\n\nA,B,10\nA,C,5\nB,D,8',
  block: 'block-beta\n  columns 2\n  a["A"] b["B"]\n  c["C"]:2',
  packet: 'packet-beta\n  0-15: "Source"\n  16-31: "Dest"',
  kanban: 'kanban\n  todo[Todo]\n    t1[Write docs]\n  done[Done]\n    t2[Ship]',
  requirement: 'requirementDiagram\n  requirement r1 {\n    id: 1\n    text: do it\n    risk: high\n    verifymethod: test\n  }\n  element e1 {\n    type: sim\n  }\n  e1 - satisfies -> r1',
  c4: 'C4Context\n  title Ctx\n  Person(u, "User")\n  System(s, "System")\n  Rel(u, s, "uses")',
  architecture: 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[DB] in api',
});
module.exports = { SAMPLES };
