import type { ImageAttachment } from 'utils';
import { defaultModel } from 'utils';
import type { IMessage, IThreads } from '@/store';
import { getDefaultThread } from '@/store';

// Kept under the free models' 2 MB attachment limit, so a visitor can repeat each demo.
const demoPhoto = '/demo/keyboard-ai.jpg';
const demoPdf = '/demo/rental-agreement.pdf';
// Raise when the demo set changes, so visitors who have the older set get the new one.
const DEMO_SET_VERSION = 3;
// The set version each demo first appeared in. Demos not listed arrived in version 1.
const demoIntroducedIn: Record<string, number> = { 'demo-tool': 2 };
const demoMessageId = (id: string) => id as IMessage['id'];

const attachment = (id: string, name: string, mediaType: string, size: number, dataUrl: string) =>
  ({ id, name, mediaType, size, dataUrl }) as ImageAttachment;

const message = (
  id: string,
  role: IMessage['role'],
  content: string,
  timestamp: number,
  extra: Partial<IMessage> = {}
): IMessage =>
  ({
    id: demoMessageId(id),
    role,
    content,
    type: 'text',
    metadata: {
      profile: role === 'user' ? null : 'normal',
      model: defaultModel,
      timestamp,
      reasoningComplete: role === 'assistant' ? Boolean(extra.reasoning) : undefined,
    },
    ...extra,
  }) as IMessage;

const createDemo = (id: string, name: string, messages: IMessage[], offset: number) => {
  const thread = getDefaultThread({ model: defaultModel });
  return {
    ...thread,
    id: `demo-${id}` as typeof thread.id,
    metadata: {
      ...thread.metadata,
      name,
      timestamp: Date.now() - offset,
      isDemo: true,
      demoVersion: DEMO_SET_VERSION,
    },
    messages,
  };
};

/**
 * Example chats for a first visit. Each one shows an everyday task and something a free model
 * really does: thinking and tables, a working page in the live preview, reading a photo,
 * summarizing a PDF and drawing a live diagram.
 */
export const createDemoWorkspace = (): {
  threads: IThreads;
  messages: Record<string, IMessage[]>;
} => {
  const now = Date.now();
  const trip = createDemo(
    'trip',
    'Plan a 3-day trip',
    [
      message(
        'demo-trip-user',
        'user',
        'Plan 3 days in Lisbon on a $600 budget, not counting flights.',
        now - 10_000
      ),
      message(
        'demo-trip-assistant',
        'assistant',
        `Here is a relaxed plan that keeps about $50 spare.

### Day 1: Old town
- Morning: Alfama's lanes and the Miradouro de Santa Luzia viewpoint
- Afternoon: Tram 28 up to Graça, then the castle
- Evening: Dinner at a small tasca in Mouraria

### Day 2: Belém
- Morning: Jerónimos Monastery, then a pastel de nata nearby
- Afternoon: Walk the river to the Belém Tower
- Evening: Sunset at LX Factory

### Day 3: Sintra day trip
- Train from Rossio (about 40 minutes)
- Pena Palace in the morning, the old town for lunch
- Back in Lisbon for a last dinner in Bairro Alto

### Budget

| Item | Cost |
| --- | ---: |
| 3 nights in a guesthouse | $270 |
| Food and coffee | $150 |
| Transit card, trams and Sintra train | $40 |
| Tickets (castle, monastery, palace) | $90 |
| Spare | $50 |
| **Total** | **$600** |

Book the Pena Palace ticket online a day ahead: it sells out in summer.`,
        now - 8_000,
        {
          reasoning:
            'The budget excludes flights, so it covers a place to stay, food, transport and tickets for 3 days. Lodging is the largest cost, so I will pick a guesthouse and keep it near 45% of the budget. Grouping each day by neighborhood cuts transit time, and Sintra fits best as its own day. I will leave a small buffer for surprises.',
        }
      ),
    ],
    0
  );
  const tool = createDemo(
    'tool',
    'Build a tip calculator',
    [
      message(
        'demo-tool-user',
        'user',
        'Build me a tip calculator that splits the bill between friends.',
        now - 15_000
      ),
      message(
        'demo-tool-assistant',
        'assistant',
        `Here it is. Type the bill, pick a tip and set how many people are paying.

\`\`\`html tip-calculator.html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tip calculator</title>
<style>
  :root { color-scheme: light; --accent: #6d5ae6; }
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0; padding: 20px; background: #fff; color: #1c1b22; }
  .card { max-width: 360px; margin: 0 auto; display: grid; gap: 16px; }
  label { display: grid; gap: 6px; font-weight: 600; font-size: 14px; }
  input { font: inherit; padding: 10px 12px; border: 1px solid #8884; border-radius: 10px; background: transparent; color: inherit; }
  .tips { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .tips button, .people button { font: inherit; padding: 10px 0; border-radius: 10px; border: 1px solid #8884; background: transparent; color: inherit; cursor: pointer; }
  .tips button[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: #fff; }
  .people { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; text-align: center; gap: 8px; }
  .total { padding: 16px; border-radius: 14px; background: color-mix(in srgb, var(--accent) 12%, transparent); display: grid; gap: 4px; }
  .total strong { font-size: 28px; }
  .muted { opacity: 0.7; font-size: 14px; }
  .group-label { font-weight: 600; font-size: 14px; margin: 0 0 6px; }
</style>
</head>
<body>
<div class="card">
  <label>Bill
    <input id="bill" type="number" inputmode="decimal" min="0" step="0.01" value="84.50">
  </label>
  <div>
    <p class="group-label" id="tip-label">Tip</p>
    <div class="tips" role="group" aria-labelledby="tip-label">
      <button type="button" data-tip="10" aria-pressed="false">10%</button>
      <button type="button" data-tip="15" aria-pressed="false">15%</button>
      <button type="button" data-tip="18" aria-pressed="true">18%</button>
      <button type="button" data-tip="20" aria-pressed="false">20%</button>
    </div>
  </div>
  <div>
    <p class="group-label" id="people-label">People</p>
    <div class="people" role="group" aria-labelledby="people-label">
      <button type="button" id="less" aria-label="One fewer person">&minus;</button>
      <span id="count">3</span>
      <button type="button" id="more" aria-label="One more person">+</button>
    </div>
  </div>
  <div class="total" aria-live="polite" aria-atomic="true">
    <span class="muted">Each person pays</span>
    <strong id="each"></strong>
    <span class="muted" id="detail"></span>
  </div>
</div>
<script>
  const bill = document.getElementById('bill');
  const tips = [...document.querySelectorAll('[data-tip]')];
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  let tip = 18;
  let people = 3;
  const update = () => {
    const amount = Math.max(0, Number(bill.value) || 0);
    const tipAmount = amount * tip / 100;
    document.getElementById('count').textContent = people;
    document.getElementById('each').textContent = money.format((amount + tipAmount) / people);
    document.getElementById('detail').textContent =
      'Tip ' + money.format(tipAmount) + ', total ' + money.format(amount + tipAmount);
  };
  tips.forEach((button) => button.addEventListener('click', () => {
    tip = Number(button.dataset.tip);
    tips.forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
    update();
  }));
  document.getElementById('less').addEventListener('click', () => { people = Math.max(1, people - 1); update(); });
  document.getElementById('more').addEventListener('click', () => { people += 1; update(); });
  bill.addEventListener('input', update);
  update();
</script>
</body>
</html>
\`\`\`

Save it as tip-calculator.html and open it in any browser. It works offline too.`,
        now - 13_000
      ),
    ],
    1_000
  );
  const photo = createDemo(
    'photo',
    'Read a photo',
    [
      message('demo-photo-user', 'user', "What's the idea behind this photo?", now - 20_000, {
        imageAttachments: [
          attachment('demo-photo-image', 'keyboard-ai.jpg', 'image/jpeg', 352_393, demoPhoto),
        ],
      }),
      message(
        'demo-photo-assistant',
        'assistant',
        'A hole torn in brown wrapping paper reveals the **A** and **I** keys of a dark keyboard. The torn flap curls back like a parcel being opened, so the photo reads as "unwrapping AI": a reveal or a new arrival. It would suit a launch announcement or a blog header about AI tools.',
        now - 18_000
      ),
    ],
    2_000
  );
  const lease = createDemo(
    'document',
    'Summarize a PDF',
    [
      message(
        'demo-document-user',
        'user',
        'What are the key dates and costs in this lease?',
        now - 30_000,
        {
          imageAttachments: [
            attachment(
              'demo-document-pdf',
              'rental-agreement.pdf',
              'application/pdf',
              94_696,
              demoPdf
            ),
          ],
        }
      ),
      message(
        'demo-document-assistant',
        'assistant',
        `**Key dates**
- Starts March 1, 2027 and ends February 29, 2028 (12 months)
- Rent is due on the 1st; a late fee applies after the 5th
- **To leave or renew, give written notice by December 31, 2027** (60 days before the end)

**Costs**
| Item | Amount |
| --- | ---: |
| Rent | $1,450 / month |
| Pet rent (one cat) | $35 / month |
| Parking (optional) | $75 / month |
| Late fee | $50 |
| Security deposit | $1,450 |

**Due at move-in:** $2,935 (first month, deposit and the first month of pet rent).

Water and trash are included; you pay electricity and internet. If nobody gives notice, the lease rolls over month to month at the same rent.`,
        now - 28_000
      ),
    ],
    3_000
  );
  const diagram = createDemo(
    'diagram',
    'Draw a flowchart',
    [
      message(
        'demo-diagram-user',
        'user',
        'Make a flowchart of how to return an online order.',
        now - 40_000
      ),
      message(
        'demo-diagram-assistant',
        'assistant',
        `Here is the usual return flow. Most shops follow these steps, though windows and refund times vary.

\`\`\`mermaid
flowchart TD
  A[Check the return window] --> B{Still within it?}
  B -- No --> C[Contact support and ask for an exception]
  B -- Yes --> D[Start a return from your order history]
  D --> E[Print the label or save the QR code]
  E --> F[Pack the item with its tags and receipt]
  F --> G[Drop it off and keep the proof of postage]
  G --> H[Refund arrives, often in 5 to 10 business days]
\`\`\``,
        now - 38_000
      ),
    ],
    4_000
  );
  const demos = [trip, tool, photo, lease, diagram];
  return {
    threads: demos.map(({ messages: _messages, ...thread }) => thread),
    messages: Object.fromEntries(demos.map(({ id, messages }) => [id, messages])),
  };
};

/** True when stored demo chats come from an older demo set, so they should be replaced. */
export const hasOutdatedDemoThreads = (threads: IThreads) =>
  threads.some(({ metadata }) => metadata.isDemo && (metadata.demoVersion ?? 1) < DEMO_SET_VERSION);

/**
 * The current demos that replace an older stored set. A demo the visitor deleted stays deleted:
 * only the demos they still had, and demos newer than their set, come back.
 */
export const createUpdatedDemoWorkspace = (storedThreads: IThreads) => {
  const workspace = createDemoWorkspace();
  const currentIds = new Set<string>(workspace.threads.map(({ id }) => id));
  const storedDemos = storedThreads.filter(({ metadata }) => metadata.isDemo);
  const storedIds = new Set<string>(storedDemos.map(({ id }) => id));
  // Demos from a retired set (ids no longer used) count as version 0, so the whole set arrives.
  const storedVersion = Math.min(
    ...storedDemos.map(({ id, metadata }) => (currentIds.has(id) ? (metadata.demoVersion ?? 1) : 0))
  );
  const isKept = (id: string) => storedIds.has(id) || (demoIntroducedIn[id] ?? 1) > storedVersion;
  return {
    threads: workspace.threads.filter(({ id }) => isKept(id)),
    messages: Object.fromEntries(Object.entries(workspace.messages).filter(([id]) => isKept(id))),
  };
};

/**
 * One line under each demo's title on the example cards. Titles and summaries must fit about
 * 144px at 14px and 12px Inter (the 15rem phone card), or every card in the strip grows a line.
 */
export const demoSummaries: Record<string, string> = {
  'demo-trip': 'Daily plan and budget',
  'demo-tool': 'A calculator you can try',
  'demo-photo': 'The idea behind a photo',
  'demo-document': 'Key dates and costs',
  'demo-diagram': 'Steps drawn as a chart',
};
