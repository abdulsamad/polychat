import type { DemoCapture } from '.';

// Captured from google/gemini-3.8-flash on 2026-12-26, which free users get too, with a key and the settings of the free route. Kept word for word.
export const diagramCapture: DemoCapture = {
  messages: [
    {
      role: 'user',
      content:
        'What happens when I tap my card to pay? Two sentences, then a top-to-bottom Mermaid flowchart with at most five boxes, in plain words.',
    },
    {
      role: 'assistant',
      content:
        'When you tap your card, the payment machine powers a tiny chip inside it using radio waves to securely transmit a one-time payment code. The machine sends this code to your bank to verify your funds, which then instantly approves or declines the transaction.\n\n```mermaid\ngraph TD\n    A[Tap card on machine] --> B[Machine reads secure details]\n    B --> C[Request sent to your bank]\n    C --> D[Bank checks and approves funds]\n    D --> E[Payment confirmed]\n```',
    },
  ],
};
