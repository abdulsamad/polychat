import type { DemoCapture } from '.';

// Captured from google/gemini-3.8-flash on 2026-12-26, which free users get too, with a key and the settings of the free route. Kept word for word.
export const contractCapture: DemoCapture = {
  messages: [
    {
      role: 'user',
      content:
        'My landlord wants to raise the rent by 9% from March 2027. Does our contract allow it?',
      imageAttachments: [
        {
          id: '8724e3cd-141a-47a3-9c0b-2fa1f6679c08',
          name: 'rental-contract.docx',
          mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          size: 38515,
          dataUrl: '',
          fileId: '65a9ad87b1b16dd62683a8c3a68d35195545499ddc86e50a27c42ca5c4d55fdb',
        },
      ],
    },
    {
      role: 'assistant',
      content:
        "**No, your contract does not allow a 9% rent increase.**\n\nAccording to **Section 4 (Changes to the rent)** of your agreement:\n\n1. **Maximum Increase Limit (Clause 4.2):** The Landlord may raise the rent once in any 12-month period, but by **no more than 5%** of the rent at that time. A 9% increase exceeds this limit.\n2. **Invalid Notice (Clause 4.4):** Any notice that demands an increase higher than what Clause 4.2 allows **has no legal effect**, and your rent remains unchanged.\n3. **Notice Period (Clause 4.3):** The Landlord is also required to provide at least **60 days' written notice** specifying the new amount and start date.\n\nBecause the proposed 9% increase violates Clause 4.2, the notice is invalid under Clause 4.4, and you are not obligated under this contract to pay the increased amount. The maximum permitted increase would be **5%** (which on the current $1,400 rent would be an increase of at most **$70**, making it $1,470/month), provided proper 60 days' written notice is given.",
    },
  ],
};
