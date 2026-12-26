import type { DemoCapture } from '.';

// Captured from google/gemini-3.8-flash on 2026-12-26, which free users get too, with a key and the settings of the free route. Kept word for word.
export const spendingCapture: DemoCapture = {
  messages: [
    {
      role: 'user',
      content:
        'Make a Sankey chart in dollars of where my pay went last month. Just the chart, no list. Here are my bank transactions.',
      imageAttachments: [
        {
          id: 'b81742f2-09cc-4ab0-9bd9-53b814370dbe',
          name: 'my-spending.csv',
          mediaType: 'text/csv',
          size: 1489,
          dataUrl: '',
          fileId: 'ea9088e44f5941b2d9007eb3ae1c3b6bcecffc370458b6446d838aa58740252b',
        },
      ],
    },
    {
      role: 'assistant',
      content:
        '```python\nimport pandas as pd\n\ndf = pd.read_csv("my-spending.csv")\n\n# Filter out income and group spending/savings by category\nexpenses = df[df["Category"] != "Income"].copy()\ncategory_spending = (\n    expenses.groupby("Category")["Amount"].sum().abs().reset_index()\n)\n\n# Total income\nincome = df[df["Category"] == "Income"]["Amount"].sum()\n\n# Remaining unspent pay\ntotal_allocated = category_spending["Amount"].sum()\nremaining = income - total_allocated\n\nsankey_data = pd.DataFrame(\n    {\n        "Source": ["Pay"] * len(category_spending),\n        "Destination": category_spending["Category"],\n        "Amount": category_spending["Amount"],\n    }\n)\n\nif remaining > 0:\n    leftover_row = pd.DataFrame(\n        [{"Source": "Pay", "Destination": "Remaining", "Amount": remaining}]\n    )\n    sankey_data = pd.concat([sankey_data, leftover_row], ignore_index=True)\n\nshow_chart(\n    sankey_data,\n    kind="sankey",\n    x="Source",\n    to="Destination",\n    y="Amount",\n    title="November Spending Flow",\n    unit="$",\n)\n```',
    },
  ],
};
