import type { ImageAttachment } from 'utils';
import { defaultModel } from 'utils';
import type { IMessage, IThreads } from '@/store';
import { getDefaultThread } from '@/store';

// Kept under the free models' 2 MB attachment limit, so a visitor can repeat each demo.
const demoPhoto = '/demo/keyboard-ai.jpg';
const demoPdf = '/demo/rental-agreement.pdf';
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
    },
    messages,
  };
};

/**
 * Example chats for a first visit. Each one shows an everyday task and something a free model
 * really does: thinking and tables, reading a photo, summarizing a PDF, drawing a live diagram.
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
    1_000
  );
  const lease = createDemo(
    'document',
    'Summarize a document',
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
    2_000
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
    3_000
  );
  const demos = [trip, photo, lease, diagram];
  return {
    threads: demos.map(({ messages: _messages, ...thread }) => thread),
    messages: Object.fromEntries(demos.map(({ id, messages }) => [id, messages])),
  };
};

/** True when stored demo chats come from an older demo set, so they should be replaced. */
export const hasOutdatedDemoThreads = (threads: IThreads) => {
  const currentIds = new Set<string>(createDemoWorkspace().threads.map(({ id }) => id));
  return threads.some(({ id, metadata }) => metadata.isDemo && !currentIds.has(id));
};
