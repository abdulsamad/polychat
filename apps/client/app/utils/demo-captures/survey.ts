import type { DemoCapture } from '.';

// Captured from anthropic/claude-sonnet-5.6 on 2026-12-26. Kept word for word.
export const surveyCapture: DemoCapture = {
  messages: [
    {
      role: 'user',
      content:
        "Turn this staff survey into a one-page PDF for the team: what's going well, what isn't, and what to fix first. Chart only the share who agree, and keep your reply to three short points.",
      imageAttachments: [
        {
          id: '73d2038b-dcc0-4dd4-b611-3f04d7a74168',
          name: 'staff-survey.xlsx',
          mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          size: 8498,
          dataUrl: '',
          fileId: '261c179cdab1860318e3d113eb7dcd18346404150ce4f0d505bab6838b587325',
        },
      ],
    },
    {
      role: 'assistant',
      content:
        "- **One-page PDF:** it covers what's going well (teamwork, pride, managers listening), what isn't (decisions, rotas, pay) and what to fix, with a chart of the share who agree.\n- **Why rotas come first:** decisions scored lowest (13 of 48 agree, against 17 for rotas), but 23 people disagree on each and rota complaints come up more often in the comments.\n- **Check before sharing:** I left out the two TEST replies, and the suggested actions are my proposals, so keep only those you can commit to.",
      fileAttachments: [
        {
          id: '0c754f98-6167-48fe-8126-51776b8b7a4e',
          name: 'staff-survey-summary.pdf',
          mediaType: 'application/pdf',
          size: 105621,
          dataUrl: '',
          fileId: 'f029f5dcb065eb4da7ad5f608d0f17c339bb79502070f58e4cd303a80d29ba1e',
        },
      ],
      pythonRuns: [
        {
          id: 'bd0aae3a-c25b-4f42-a15f-2dd8cbb59340',
          code: "import pandas as pd\na=pd.read_excel('staff-survey.xlsx',sheet_name=None)\ndf=a['Answers'];print(df.to_csv(index=False));print(a['Questions'].to_string());print(list(a))",
          status: 'done',
          output:
            "Reply,Team,Years here,Q1,Q2,Q3,Q4,Q5,Q6,Q7,Q8,Comment\n1,TEST,1,5,5,5,5,5,5,5,5,TEST - please ignore\n2,Delivery,8,5,5,4,5,3,3,3,1,\n3,Office,1,4,5,5,4,5,4,4,3,\n4,Delivery,4,4,5,3,5,3,2,1,1,Rota changes by text message at night.\n5,Kitchen,4,4,1,4,3,3,2,5,2,Please tell us before the menu changes.\n6,Shop floor,5,4,4,3,4,4,3,1,1,\n7,Shop floor,11,5,5,4,3,1,1,2,1,\n8,Delivery,3,2,4,5,3,4,2,2,2,\n9,Shop floor,2,3,4,4,3,4,4,2,3,\n10,Shop floor,2,5,5,5,5,4,2,4,3,\n11,Shop floor,5,4,5,1,1,3,4,1,1,Rota came out on Friday for the Monday after.\n12,Shop floor,0,4,4,4,4,4,3,5,5,Proud of how we handled the summer rush.\n13,Office,8,4,4,4,4,3,4,2,4,Decisions seem to happen in a meeting nobody hears about.\n14,Office,2,4,3,3,3,1,4,4,2,\n15,Shop floor,6,4,4,4,3,5,4,2,2,\n16,Shop floor,2,5,4,4,3,4,5,4,2,\"Great team, we always cover for each other.\"\n17,Delivery,3,4,4,5,4,4,4,1,4,\"Good people here, but I never know my week.\"\n18,Kitchen,1,4,2,4,3,2,4,2,2,\n19,Delivery,0,5,5,4,5,3,3,4,3,\n20,Shop floor,0,5,3,5,2,5,3,4,2,\n21,Shop floor,0,5,5,4,4,4,3,4,4,Pay has not kept up with prices.\n22,Shop floor,4,5,5,4,4,4,2,5,2,The new tills are much faster.\n23,Kitchen,11,5,3,4,4,4,3,4,1,\n24,Shop floor,2,4,4,5,5,2,3,4,5,\n25,Kitchen,1,5,4,4,5,4,4,2,2,\n26,Kitchen,1,5,4,4,5,3,1,4,3,\n27,Delivery,1,4,4,4,2,4,4,1,4,I get my shifts two days before. I can't plan anything.\n28,TEST,1,1,1,1,1,1,1,1,1,TEST - please ignore\n29,Shop floor,4,5,5,5,2,5,5,2,5,\n30,Kitchen,4,3,5,5,4,4,2,2,4,My manager always makes time for me.\n31,Shop floor,4,4,2,5,1,4,2,3,3,\n32,Shop floor,1,5,5,5,4,4,4,3,2,\n33,Shop floor,1,5,4,4,4,2,1,2,1,\n34,Office,4,4,4,3,3,4,3,3,4,\n35,Shop floor,1,4,4,3,5,3,3,3,3,Would like to know why we stopped opening on Sundays.\n36,Kitchen,6,3,5,2,4,5,3,1,4,Best crew I have worked with.\n37,Delivery,3,5,3,3,4,4,5,1,4,The new van is a big help.\n38,Office,11,4,4,5,5,3,2,5,2,\n39,Shop floor,2,5,5,2,4,3,1,5,2,\n40,Kitchen,0,5,5,5,4,4,4,2,4,The second oven is still broken.\n41,Kitchen,3,4,5,5,4,3,5,4,3,\n42,Kitchen,2,5,4,2,2,5,3,3,4,\n43,Kitchen,1,4,4,3,4,5,2,1,3,\n44,Delivery,6,2,4,4,5,3,2,2,2,\n45,Office,4,5,5,3,4,4,1,2,2,Happy here overall.\n46,Delivery,1,5,3,2,2,2,4,1,3,Please fix the rota first.\n47,Kitchen,8,4,4,5,2,5,5,3,3,\n48,Delivery,3,5,4,5,4,5,2,2,2,\n49,Office,1,4,5,4,5,5,4,3,1,\n50,Office,5,5,3,4,4,2,3,5,3,Flexible hours help a lot.\n\n  Question Wording (1 = strongly disagree, 5 = strongly agree)\n0       Q1                     My team helps me when I need it\n1       Q2                            I am proud of what we do\n2       Q3                            My manager listens to me\n3       Q4                             I have the tools I need\n4       Q5                      I would recommend working here\n5       Q6                                    I am paid fairly\n6       Q7                          I get my rota early enough\n7       Q8                       I know how decisions are made\n['Answers', 'Questions']\n",
        },
        {
          id: '1beac243-6127-42e4-862a-3fbe3e437a8c',
          code: "d=df[df.Team!='TEST'];q=[f'Q{i}' for i in range(1,9)]\nprint(len(d),d[q].isna().sum().sum(),d[q].stack().value_counts(),d.drop(columns='Reply').duplicated().sum())\nprint((d[q]>=4).sum(),(d[q]>=4).mean()*100,(d[q]<=2).mean()*100,(d[q]==3).mean()*100)\nprint(d.Team.value_counts(),(d.groupby('Team')[q].agg(lambda s:(s>=4).mean())*100).round())\nprint(d.Comment.notna().sum(),d[d.Comment.notna()][['Team','Comment']].to_string())",
          status: 'done',
          output:
            "48 0 4    136\n5     90\n3     71\n2     59\n1     28\nName: count, dtype: int64 0\nQ1    43\nQ2    39\nQ3    35\nQ4    31\nQ5    29\nQ6    19\nQ7    17\nQ8    13\ndtype: int64 Q1    89.583333\nQ2    81.250000\nQ3    72.916667\nQ4    64.583333\nQ5    60.416667\nQ6    39.583333\nQ7    35.416667\nQ8    27.083333\ndtype: float64 Q1     4.166667\nQ2     6.250000\nQ3    10.416667\nQ4    16.666667\nQ5    14.583333\nQ6    33.333333\nQ7    47.916667\nQ8    47.916667\ndtype: float64 Q1     6.250000\nQ2    12.500000\nQ3    16.666667\nQ4    18.750000\nQ5    25.000000\nQ6    27.083333\nQ7    16.666667\nQ8    25.000000\ndtype: float64\nTeam\nShop floor    18\nKitchen       12\nDelivery      10\nOffice         8\nName: count, dtype: int64                Q1    Q2    Q3    Q4    Q5    Q6    Q7    Q8\nTeam                                                       \nDelivery     80.0  80.0  70.0  70.0  50.0  40.0  10.0  30.0\nKitchen      83.0  75.0  75.0  67.0  67.0  42.0  33.0  33.0\nOffice      100.0  75.0  62.0  75.0  50.0  50.0  50.0  25.0\nShop floor   94.0  89.0  78.0  56.0  67.0  33.0  44.0  22.0\n18           Team                                                    Comment\n3     Delivery                     Rota changes by text message at night.\n4      Kitchen                    Please tell us before the menu changes.\n10  Shop floor              Rota came out on Friday for the Monday after.\n11  Shop floor                   Proud of how we handled the summer rush.\n12      Office  Decisions seem to happen in a meeting nobody hears about.\n15  Shop floor                Great team, we always cover for each other.\n16    Delivery                Good people here, but I never know my week.\n20  Shop floor                           Pay has not kept up with prices.\n21  Shop floor                             The new tills are much faster.\n26    Delivery    I get my shifts two days before. I can't plan anything.\n29     Kitchen                       My manager always makes time for me.\n34  Shop floor      Would like to know why we stopped opening on Sundays.\n35     Kitchen                              Best crew I have worked with.\n36    Delivery                                 The new van is a big help.\n39     Kitchen                           The second oven is still broken.\n44      Office                                        Happy here overall.\n45    Delivery                                 Please fix the rota first.\n49      Office                                 Flexible hours help a lot.\n",
        },
        {
          id: '8fbf06f5-8e59-4953-80f5-a2e041e1b884',
          code: "from fpdf import FPDF\nlabels=[\"My team helps me when I need it\",\"I am proud of what we do\",\"My manager listens to me\",\"I have the tools I need\",\"I would recommend working here\",\"I am paid fairly\",\"I get my rota early enough\",\"I know how decisions are made\"]\npng=chart_image(pd.DataFrame({'Statement':labels,'Agree':((d[q]>=4).mean()*100).round().values}),'barh',x='Statement',y='Agree',unit='%',title='Share who agree (4 or 5 out of 5)')\npdf=FPDF(format='A4');pdf.set_margins(16,14);pdf.set_auto_page_break(True,12);pdf.add_page()\ndef p(t,s=10.5,st='',g=1.5):\n    pdf.set_font('Helvetica',st,s);pdf.multi_cell(0,s*0.48,t,new_x='LMARGIN',new_y='NEXT',markdown=True);pdf.ln(g)\np(\"Staff survey: what you told us\",18,'B')\np(\"48 replies: Shop floor 18, Kitchen 12, Delivery 10, Office 8.\",9.5)\npdf.image(png,w=pdf.epw*0.92,x=pdf.l_margin+pdf.epw*0.04);pdf.ln(3)\np(\"What's going well\",13,'B')\np(\"- **We help each other:** 43 of 48 agree their team helps when needed.\\n- **We're proud of the work:** 39 of 48.\\n- **Managers listen:** 35 of 48.\")\np(\"What isn't\",13,'B')\np(\"- **Decisions:** only 13 of 48 know how they are made; 23 disagree.\\n- **Rotas:** only 17 of 48 get them early enough; 23 disagree. In Delivery, just 1 of 10 agrees.\\n- **Pay:** 19 of 48 feel fairly paid; 16 disagree.\")\np(\"What to fix first (proposed)\",13,'B')\np(\"**1. Rotas.** As many disagree here as on decisions, and more comments raise it: late notice, night-time changes and difficulty planning. Agree a fixed day for publishing rotas, with a minimum notice period, and a clear way to tell people about changes.\")\np(\"**2. Decisions.** After decisions are made, share a short note: what was decided, why, and what changes. Tell teams about changes, such as to the menu, before they happen.\")\np(\"**3. Pay.** Explain how pay is set and when it is next reviewed.\")\np(\"**Also:** one comment says the second oven is still broken. Check it and give a repair date.\")\npdf.output('/output/staff-survey-summary.pdf')\nimport pypdf;print(len(pypdf.PdfReader('/output/staff-survey-summary.pdf').pages))",
          status: 'done',
          output: '1\n',
        },
      ],
      reasoning:
        "I'm dropping the TEST rows, leaving 48 replies, and counting agreement as a score of 4 or 5. I also need to check for blanks and duplicates, then work out the team breakdown, keeping small groups in. The output is a one-page PDF. On anonymity, comments could identify people, so I'm weighing whether to paraphrase or quote; for a team audience I'd lean toward summarising themes with counts, maybe with a few anonymised quotes.\n\nI'm comparing the agree and disagree counts for Q7 and Q8, and Q8 has the lowest agree figure. Q7 and Q8 both show 23 disagree, so the disagreement is equal, and I'm noting the comment counts for the rota and decisions sections before deciding what to fix first.\n\nI'm weighing whether the pay figures and the broken oven belong in the recommendations, and I'm planning to label every action as a proposal rather than a promise, keeping the rota notice period out of it.\n\n",
      metadata: {
        usage: {
          inputTokens: 23684,
          outputTokens: 1999,
          totalTokens: 25683,
          reasoningTokens: 430,
          cachedInputTokens: 0,
        },
        timing: {
          ttftMs: 28104,
          totalMs: 28116,
        },
        firstInputTokens: 3483,
      },
    },
  ],
};
