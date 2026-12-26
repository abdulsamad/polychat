import type { DemoCapture } from '.';

// Captured from anthropic/claude-sonnet-5.6 on 2026-12-26. Kept word for word.
export const forecastCapture: DemoCapture = {
  messages: [
    {
      role: 'user',
      content:
        'How many visitors should our museum expect next year, and when will we need extra staff? Keep it short, no table, and show me the forecast with its likely range in a chart.',
      imageAttachments: [
        {
          id: '564c11ca-6783-409f-91ee-d284f2548edb',
          name: 'museum-visitors.csv',
          mediaType: 'text/csv',
          size: 796,
          dataUrl: '',
          fileId: '0047c69eaf8ba8740afd84be12a37b39c96e10c8cd6f71681a01b1738662fb60',
        },
      ],
    },
    {
      role: 'assistant',
      content:
        "**Plan for about 80,000 visitors in 2027**, likely between 78,000 and 82,000 (80% range). That's about 4% up on 2026's 76,900.\n\n**When you'll need extra staff**\n- **August is the peak:** about 10,600 visitors (likely 10,100–11,100).\n- **July is next:** about 9,800 (likely 9,400–10,200). Together, these two months run roughly 50–60% above an average month, so have extra staff in place by 1 July.\n- **April to June is a smaller step up:** about 6,600–7,200 a month. Consider some weekend or part-time cover, especially in June.\n- **January is the quietest:** about 4,300, so it's a good time for training and leave.\n\nI left March 2024 out of the model because its 2,646 visitors were about half the usual March level. If that was caused by something that could recur, such as a closure for works, plan for it separately.\n\nThe ranges assume past patterns continue, with no closures, major exhibitions or price changes. In checks against 2025 and 2026, using only earlier data, the annual totals were off by about 4% each time, so treat the range as a guide rather than a guarantee. Monthly totals also can't show busy days, so check daily or hourly figures before setting rotas.",
      pythonRuns: [
        {
          id: '389a9f92-6c15-4522-a9e7-b9c8c5cef1b4',
          code: "\nimport pandas as pd, numpy as np, statsmodels.api as sm\nfrom statsmodels.tsa.holtwinters import ExponentialSmoothing\nfrom statsmodels.tsa.statespace.sarimax import SARIMAX\nd=pd.read_csv('museum-visitors.csv',parse_dates=['Month'],index_col='Month').Visitors.asfreq('MS')\nprint(d.resample('YS').sum())\nprint((d/d.groupby(d.index.year).transform('mean')).groupby(d.index.month).mean())\n# March 2024 is an outlier: treat as missing\nc=d.copy(); c['2024-03-01']=np.nan\nm=SARIMAX(np.log(c),order=(0,1,1),seasonal_order=(0,1,1,12)).fit(disp=False)\nf=m.get_forecast(12); ci=f.conf_int(alpha=0.2)\nout=pd.DataFrame({'Forecast':np.exp(f.predicted_mean),'low':np.exp(ci.iloc[:,0]),'high':np.exp(ci.iloc[:,1])}).round()\nprint(out, out.sum(), m.params)\n# annual total interval by simulation\ns=np.exp(m.simulate(12,repetitions=5000,anchor='end',random_state=1))\nt=np.asarray(s).reshape(12,-1).sum(0); print(np.percentile(t,[10,50,90]))\n# backtest\nfor y in [2025,2026]:\n    tr=np.log(c[:f'{y-1}-12'])\n    p=np.exp(SARIMAX(tr,order=(0,1,1),seasonal_order=(0,1,1,12)).fit(disp=False).forecast(12))\n    a=d[str(y)]; print(y,(abs(p-a)/a).mean(),p.sum()/a.sum()-1)\nh=pd.concat([pd.DataFrame({'Actual':d['2024':]}),out],axis=1)\nh.index=h.index.strftime('%b %Y'); h=h.rename_axis('Month').reset_index()\nshow_chart(h,'line',x='Month',y=['Actual','Forecast'],low='low',high='high',title='Monthly visitors: 2027 forecast with 80% likely range',y_title='Visitors')\n",
          status: 'done',
          output:
            "Month\n2022-01-01    65250\n2023-01-01    66510\n2024-01-01    68643\n2025-01-01    73688\n2026-01-01    76903\nFreq: YS-JAN, Name: Visitors, dtype: int64\nMonth\n1     0.651962\n2     0.792433\n3     0.838201\n4     1.005801\n5     1.038145\n6     1.094593\n7     1.482071\n8     1.605515\n9     0.972239\n10    1.026583\n11    0.731111\n12    0.761346\nName: Visitors, dtype: float64\n            Forecast      low     high\n2027-01-01    4306.0   4138.0   4482.0\n2027-02-01    5235.0   5026.0   5452.0\n2027-03-01    6185.0   5930.0   6451.0\n2027-04-01    6645.0   6370.0   6931.0\n2027-05-01    6859.0   6570.0   7161.0\n2027-06-01    7231.0   6922.0   7555.0\n2027-07-01    9785.0   9359.0  10230.0\n2027-08-01   10606.0  10137.0  11096.0\n2027-09-01    6423.0   6134.0   6724.0\n2027-10-01    6779.0   6470.0   7102.0\n2027-11-01    4827.0   4604.0   5061.0\n2027-12-01    5026.0   4790.0   5273.0 Forecast    79907.0\nlow         76450.0\nhigh        83518.0\ndtype: float64 ma.L1      -0.796416\nma.S.L12   -0.959921\nsigma2      0.000824\ndtype: float64\n[77823.96294503 79921.97639197 82061.50778422]\n/lib/python3.14/site-packages/statsmodels/tsa/statespace/sarimax.py:866: UserWarning: Too few observations to estimate starting parameters for seasonal ARMA. All parameters except for variances will be set to zeros.\n  warn('Too few observations to estimate starting parameters%s.'\n2025 0.05184585002505335 0.04370798152647448\n2026 0.04286871793113903 -0.038478482628287236\n",
          charts: [
            {
              kind: 'line',
              title: 'Monthly visitors: 2027 forecast with 80% likely range',
              x: 'Month',
              series: ['Actual', 'Forecast'],
              rows: [
                ['Jan 2024', 3889, null, null, null],
                ['Feb 2024', 4707, null, null, null],
                ['Mar 2024', 2646, null, null, null],
                ['Apr 2024', 5590, null, null, null],
                ['May 2024', 5912, null, null, null],
                ['Jun 2024', 6393, null, null, null],
                ['Jul 2024', 8839, null, null, null],
                ['Aug 2024', 9557, null, null, null],
                ['Sep 2024', 5768, null, null, null],
                ['Oct 2024', 6291, null, null, null],
                ['Nov 2024', 4399, null, null, null],
                ['Dec 2024', 4652, null, null, null],
                ['Jan 2025', 4013, null, null, null],
                ['Feb 2025', 4814, null, null, null],
                ['Mar 2025', 5513, null, null, null],
                ['Apr 2025', 6251, null, null, null],
                ['May 2025', 6443, null, null, null],
                ['Jun 2025', 6671, null, null, null],
                ['Jul 2025', 9369, null, null, null],
                ['Aug 2025', 9707, null, null, null],
                ['Sep 2025', 6016, null, null, null],
                ['Oct 2025', 6185, null, null, null],
                ['Nov 2025', 4256, null, null, null],
                ['Dec 2025', 4450, null, null, null],
                ['Jan 2026', 4168, null, null, null],
                ['Feb 2026', 5084, null, null, null],
                ['Mar 2026', 6101, null, null, null],
                ['Apr 2026', 6498, null, null, null],
                ['May 2026', 6612, null, null, null],
                ['Jun 2026', 6949, null, null, null],
                ['Jul 2026', 9020, null, null, null],
                ['Aug 2026', 10241, null, null, null],
                ['Sep 2026', 6198, null, null, null],
                ['Oct 2026', 6615, null, null, null],
                ['Nov 2026', 4671, null, null, null],
                ['Dec 2026', 4746, null, null, null],
                ['Jan 2027', null, 4306, 4138, 4482],
                ['Feb 2027', null, 5235, 5026, 5452],
                ['Mar 2027', null, 6185, 5930, 6451],
                ['Apr 2027', null, 6645, 6370, 6931],
                ['May 2027', null, 6859, 6570, 7161],
                ['Jun 2027', null, 7231, 6922, 7555],
                ['Jul 2027', null, 9785, 9359, 10230],
                ['Aug 2027', null, 10606, 10137, 11096],
                ['Sep 2027', null, 6423, 6134, 6724],
                ['Oct 2027', null, 6779, 6470, 7102],
                ['Nov 2027', null, 4827, 4604, 5061],
                ['Dec 2027', null, 5026, 4790, 5273],
              ],
              yTitle: 'Visitors',
              band: {
                of: 1,
                low: 'low',
                high: 'high',
              },
            },
          ],
        },
      ],
      reasoning:
        "The backtest errors are running about 4-5% per month, with the annual figure within ±4%, which is acceptable. I'm estimating the annual total at roughly 80,000, with a range of 78,000 to 82,000. For staffing, July and August are clearly needed, and I'm setting March 2024 aside.\n\n",
      metadata: {
        usage: {
          inputTokens: 6474,
          outputTokens: 1299,
          totalTokens: 7773,
          reasoningTokens: 67,
          cachedInputTokens: 0,
        },
        timing: {
          ttftMs: 18806,
          totalMs: 18820,
        },
        firstInputTokens: 2453,
      },
    },
  ],
};
