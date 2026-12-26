import type { DemoCapture } from '.';

// Captured from openai/gpt-6.2-sol on 2026-12-26. Kept word for word.
export const profitCapture: DemoCapture = {
  messages: [
    {
      role: 'user',
      content:
        'Our bike shop sold more this year but made less profit. Why? Show me in a chart, in dollars.',
      imageAttachments: [
        {
          id: 'b3e659d1-d909-4b25-acbe-20fdc9c3eb5b',
          name: 'bike-shop-sales.csv',
          mediaType: 'text/csv',
          size: 251611,
          dataUrl: '',
          fileId: 'e4a31412f2a04348da6465ae5cd44c01b626744703a942aca700694350b26bdb',
        },
      ],
    },
    {
      role: 'assistant',
      content:
        '**You sold more, but bikes cost more to sell.** Sales rose **$35,327 (10.1%)** in 2026, while the cost of what you sold rose **$47,910**. That left gross profit down **$12,583 (8.7%)**, from **$144,406** to **$131,822**.\n\nThe chart shows the biggest hit: **higher bike unit costs took $28,071 off gross profit** compared with what the same bikes would have earned at 2025 costs. Unit costs rose across all four bike models from March, but selling prices stayed flat. A road bike, for example, still sold for **$1,249**, but gross profit per bike fell from **$374.70** to **$219.07**.\n\nYou sold **15 more bikes**, yet bike gross profit fell **$20,684**. Repairs added **$8,610** in gross profit and parts added **$1,082**, partly offsetting the drop; accessories contributed **$1,592 less**.\n\n*Both years cover 2 January to 23 December. Gross profit is sales minus the item costs recorded in the file, before overheads. Exact duplicate rows were excluded.*',
      pythonRuns: [
        {
          id: '880931ec-ffe7-4b76-adbc-4ddce1c6f19b',
          code: "import pandas as pd\ns=pd.read_csv('bike-shop-sales.csv'); print(s.shape,s.isna().sum(),s.dtypes,sep='\\n'); print(s.Date.min(),s.Date.max()); print(s.groupby(s.Date.str[:7]).size().to_string()); print(s[['Qty','Price','Cost']].describe()); print('duplicates',s.duplicated().sum()); print(s.groupby(['Category','Item']).size())",
          status: 'done',
          output:
            '(4169, 9)\nOrder        0\nDate         0\nTime         0\nCategory     0\nItem         0\nQty          0\nPrice        0\nCost         0\nPayment     31\ndtype: int64\nOrder         int64\nDate            str\nTime            str\nCategory        str\nItem            str\nQty           int64\nPrice           str\nCost        float64\nPayment         str\ndtype: object\n2025-01-02 2026-12-23\nDate\n2025-01     98\n2025-02    101\n2025-03    202\n2025-04    201\n2025-05    213\n2025-06    223\n2025-07    189\n2025-08    200\n2025-09    158\n2025-10    166\n2025-11    123\n2025-12    148\n2026-01    101\n2026-02    120\n2026-03    197\n2026-04    219\n2026-05    240\n2026-06    238\n2026-07    186\n2026-08    186\n2026-09    189\n2026-10    160\n2026-11    139\n2026-12    172\n               Qty         Cost\ncount  4169.000000  4169.000000\nmean      1.307748   103.635953\nstd       0.588632   226.567227\nmin       1.000000    11.250000\n25%       1.000000    18.700000\n50%       1.000000    21.250000\n75%       1.000000    39.500000\nmax       3.000000  1029.930000\nduplicates 14\nCategory     Item         \nAccessories  Helmet           230\n             Lights           171\n             Lock             218\n             Pannier bag      207\nBikes        City bike        150\n             Kids bike        147\n             Road bike        152\n             Trail bike       130\nParts        Brake pads       345\n             Chain            321\n             Saddle           377\n             Tire             349\nRepairs      Basic service    447\n             Full service     385\n             Wheel repair     479\nRepairs      Basic service      8\n             Full service      12\n             Wheel repair      10\nrepairs      Basic service     12\n             Full service      15\n             Wheel repair       4\ndtype: int64\n',
        },
        {
          id: '8f3f401e-ac02-44f3-8201-fd3f67063140',
          code: "p=pd.to_numeric(s.Price,errors='coerce'); print(s.loc[p.isna()].to_string(index=False)); print(s[s.duplicated(keep=False)].to_string(index=False)); print(s.groupby(s.Date.str[:4]).Date.agg(['min','max'])); print(s.Category.unique()); print(s.Item.unique())",
          status: 'done',
          output:
            " Order       Date  Time Category      Item  Qty     Price    Cost Payment\n 22759 2026-05-01 14:56    Bikes Road bike    1 $1,249.00 1029.93    Cash\n 22872 2026-05-15 14:56    Bikes Road bike    1 $1,249.00 1029.93    Card\n 22985 2026-06-05 09:36    Bikes Road bike    1 $1,249.00 1029.93    Card\n 23121 2026-06-20 14:51    Bikes Road bike    1 $1,249.00 1029.93  Online\n 23226 2026-07-11 11:20    Bikes Road bike    1 $1,249.00 1029.93    Card\n 23626 2026-09-24 17:56    Bikes Road bike    1 $1,249.00 1029.93    Card\n 23819 2026-11-06 12:27    Bikes Road bike    1 $1,249.00 1029.93    Card\n 23942 2026-12-03 17:29    Bikes Road bike    1 $1,249.00 1029.93    Card\n 23943 2026-12-03 17:36    Bikes Road bike    1 $1,249.00 1029.93  Online\n Order       Date  Time    Category       Item  Qty   Price    Cost Payment\n 22278 2026-01-31 11:07       Bikes  Kids bike    1  290.00  203.00    Card\n 22278 2026-01-31 11:07       Bikes  Kids bike    1  290.00  203.00    Card\n 22294 2026-02-05 10:15 Accessories       Lock    1   45.00   22.50    Card\n 22294 2026-02-05 10:15 Accessories       Lock    1   45.00   22.50    Card\n 22599 2026-04-06 15:52 Accessories       Lock    2   45.00   22.50    Cash\n 22599 2026-04-06 15:52 Accessories       Lock    2   45.00   22.50    Cash\n 22811 2026-05-07 17:25       Bikes  Road bike    1 1249.00 1029.93    Card\n 22811 2026-05-07 17:25       Bikes  Road bike    1 1249.00 1029.93    Card\n 22933 2026-05-27 14:40       Bikes  Road bike    1 1249.00 1029.93    Card\n 22933 2026-05-27 14:40       Bikes  Road bike    1 1249.00 1029.93    Card\n 23149 2026-06-27 09:47       Bikes Trail bike    1  980.00  808.11    Card\n 23149 2026-06-27 09:47       Bikes Trail bike    1  980.00  808.11    Card\n 23403 2026-08-13 17:13 Accessories     Helmet    1   59.00   29.50    Card\n 23403 2026-08-13 17:13 Accessories     Helmet    1   59.00   29.50    Card\n 23449 2026-08-22 12:11       Bikes  Kids bike    1  290.00  239.13    Card\n 23449 2026-08-22 12:11       Bikes  Kids bike    1  290.00  239.13    Card\n 23560 2026-09-12 16:16       Bikes  Kids bike    1  290.00  239.13  Online\n 23560 2026-09-12 16:16       Bikes  Kids bike    1  290.00  239.13  Online\n 23612 2026-09-22 12:01       Bikes  Kids bike    1  290.00  239.13  Online\n 23612 2026-09-22 12:01       Bikes  Kids bike    1  290.00  239.13  Online\n 23740 2026-10-17 12:12       Bikes  Kids bike    1  290.00  239.13    Card\n 23740 2026-10-17 12:12       Bikes  Kids bike    1  290.00  239.13    Card\n 23799 2026-10-31 12:11       Bikes Trail bike    1  980.00  808.11    Card\n 23799 2026-10-31 12:11       Bikes Trail bike    1  980.00  808.11    Card\n 23872 2026-11-20 09:20 Accessories     Helmet    1   59.00   29.50  Online\n 23872 2026-11-20 09:20 Accessories     Helmet    1   59.00   29.50  Online\n 23938 2026-12-03 11:37       Bikes Trail bike    1  980.00  808.11    Card\n 23938 2026-12-03 11:37       Bikes Trail bike    1  980.00  808.11    Card\n             min         max\nDate                        \n2025  2025-01-02  2025-12-23\n2026  2026-01-02  2026-12-23\n<StringArray>\n['Parts', 'Accessories', 'Repairs', 'Bikes', 'Repairs ', 'repairs']\nLength: 6, dtype: str\n<StringArray>\n[   'Brake pads',          'Lock',  'Wheel repair',        'Helmet', 'Basic service',        'Saddle',        'Lights',     'City bike',  'Full service',\n   'Pannier bag',          'Tire',         'Chain',     'Road bike',    'Trail bike',     'Kids bike']\nLength: 15, dtype: str\n",
        },
        {
          id: 'df8175b3-89d6-4016-806f-fa906ac27870',
          code: "d=s.drop_duplicates().copy();d['Year']=d.Date.str[:4];d.Category=d.Category.str.strip().str.title(); d.Price=pd.to_numeric(d.Price.str.replace(r'[$,]','',regex=True)); d['Sales']=d.Qty*d.Price; d['Total cost']=d.Qty*d.Cost; d['Gross profit']=d.Sales-d['Total cost']; cols=['Qty','Sales','Total cost','Gross profit']; print(d.groupby('Year')[cols].sum());print(d.groupby('Year').Order.nunique()); print(d.groupby(['Category','Year'])[cols].sum());print(d[d.Category.eq('Bikes')].groupby(['Year',d.Date.str[5:7],'Item']).Cost.unique().unstack('Item').to_string());print(d.groupby(['Item','Year']).Price.unique().to_string())",
          status: 'done',
          output:
            '       Qty     Sales  Total cost  Gross profit\nYear                                          \n2025  2661  348757.0   204351.50     144405.50\n2026  2776  384084.0   252261.88     131822.12\nYear\n2025    1786\n2026    1876\nName: Order, dtype: int64\n                   Qty     Sales  Total cost  Gross profit\nCategory    Year                                          \nAccessories 2025   680   36883.0    18441.50      18441.50\n            2026   606   33700.0    16850.00      16850.00\nBikes       2025   277  212182.0   148527.40      63654.60\n            2026   292  236808.0   193837.08      42970.92\nParts       2025  1074   41532.0    22842.60      18689.40\n            2026  1136   43936.0    24164.80      19771.20\nRepairs     2025   630   58160.0    14540.00      43620.00\n            2026   742   69640.0    17410.00      52230.00\nItem      City bike Kids bike  Road bike Trail bike\nYear Date                                          \n2025 01     [448.0]       NaN    [874.3]    [686.0]\n     02         NaN   [203.0]    [874.3]    [686.0]\n     03     [448.0]   [203.0]    [874.3]    [686.0]\n     04     [448.0]   [203.0]    [874.3]    [686.0]\n     05     [448.0]   [203.0]    [874.3]    [686.0]\n     06     [448.0]   [203.0]    [874.3]    [686.0]\n     07     [448.0]   [203.0]    [874.3]    [686.0]\n     08     [448.0]   [203.0]    [874.3]    [686.0]\n     09     [448.0]   [203.0]    [874.3]    [686.0]\n     10     [448.0]   [203.0]    [874.3]    [686.0]\n     11         NaN   [203.0]    [874.3]    [686.0]\n     12     [448.0]   [203.0]    [874.3]    [686.0]\n2026 01     [448.0]   [203.0]    [874.3]        NaN\n     02     [448.0]   [203.0]    [874.3]    [686.0]\n     03    [527.74]  [239.13]  [1029.93]   [808.11]\n     04    [527.74]  [239.13]  [1029.93]   [808.11]\n     05    [527.74]  [239.13]  [1029.93]   [808.11]\n     06    [527.74]  [239.13]  [1029.93]   [808.11]\n     07    [527.74]  [239.13]  [1029.93]   [808.11]\n     08    [527.74]  [239.13]  [1029.93]   [808.11]\n     09    [527.74]  [239.13]  [1029.93]   [808.11]\n     10    [527.74]  [239.13]  [1029.93]   [808.11]\n     11    [527.74]  [239.13]  [1029.93]   [808.11]\n     12    [527.74]  [239.13]  [1029.93]   [808.11]\nItem           Year\nBasic service  2025      [85.0]\n               2026      [85.0]\nBrake pads     2025      [22.0]\n               2026      [22.0]\nChain          2025      [34.0]\n               2026      [34.0]\nCity bike      2025     [640.0]\n               2026     [640.0]\nFull service   2025     [160.0]\n               2026     [160.0]\nHelmet         2025      [59.0]\n               2026      [59.0]\nKids bike      2025     [290.0]\n               2026     [290.0]\nLights         2025      [32.0]\n               2026      [32.0]\nLock           2025      [45.0]\n               2026      [45.0]\nPannier bag    2025      [79.0]\n               2026      [79.0]\nRoad bike      2025    [1249.0]\n               2026    [1249.0]\nSaddle         2025      [58.0]\n               2026      [58.0]\nTire           2025      [38.0]\n               2026      [38.0]\nTrail bike     2025     [980.0]\n               2026     [980.0]\nWheel repair   2025      [45.0]\n               2026      [45.0]\n',
        },
        {
          id: 'b3a74419-51d3-46d4-b801-df0cf92c0f66',
          code: "annual=d.groupby('Year')[cols].sum(); ch=annual.loc['2026']-annual.loc['2025']; print(ch); print('Change %',100*ch/annual.loc['2025']); print('Gross margin %',100*annual['Gross profit']/annual['Sales']); g=d.groupby(['Category','Year'])[cols].sum().unstack('Year'); delta=(g['Gross profit']['2026']-g['Gross profit']['2025']).round(2); print(delta); b=d[(d.Year=='2026') & (d.Category=='Bikes')].copy(); old=d[d.Year=='2025'].groupby('Item').Cost.first(); b['extra']=b.Qty*(b.Cost-b.Item.map(old)); extra=round(b.extra.sum(),2); print('Extra bike cost',extra,'bike sales volume and mix at 2025 costs',round(delta['Bikes']+extra,2)); print('bike figures',g.loc['Bikes']); print('example',1249-874.30,1249-1029.93); bridge=pd.DataFrame({'Driver':['2025 gross profit','Bike sales volume and mix','Higher bike unit costs','Repairs','Parts','Accessories','2026 gross profit'],'Change in gross profit':[annual.loc['2025','Gross profit'],round(delta['Bikes']+extra,2),-extra,delta['Repairs'],delta['Parts'],delta['Accessories'],annual.loc['2026','Gross profit']]}); print(bridge.to_string(index=False)); show_chart(bridge,'waterfall',x='Driver',y='Change in gross profit',totals=['2025 gross profit','2026 gross profit'],title='Higher bike costs drove the drop in gross profit, 2025 to 2026',unit='$')",
          status: 'done',
          output:
            'Qty               115.00\nSales           35327.00\nTotal cost      47910.38\nGross profit   -12583.38\ndtype: float64\nChange % Qty              4.321684\nSales           10.129402\nTotal cost      23.445084\nGross profit    -8.713920\ndtype: float64\nGross margin % Year\n2025    41.405764\n2026    34.321169\ndtype: float64\nCategory\nAccessories    -1591.50\nBikes         -20683.68\nParts           1081.80\nRepairs         8610.00\ndtype: float64\nExtra bike cost 28071.48 bike sales volume and mix at 2025 costs 7387.8\nbike figures               Year\nQty           2025       277.00\n              2026       292.00\nSales         2025    212182.00\n              2026    236808.00\nTotal cost    2025    148527.40\n              2026    193837.08\nGross profit  2025     63654.60\n              2026     42970.92\nName: Bikes, dtype: float64\nexample 374.70000000000005 219.06999999999994\n                   Driver  Change in gross profit\n        2025 gross profit               144405.50\nBike sales volume and mix                 7387.80\n   Higher bike unit costs               -28071.48\n                  Repairs                 8610.00\n                    Parts                 1081.80\n              Accessories                -1591.50\n        2026 gross profit               131822.12\n',
          charts: [
            {
              kind: 'waterfall',
              title: 'Higher bike costs drove the drop in gross profit, 2025 to 2026',
              x: 'Driver',
              series: ['Change in gross profit'],
              rows: [
                ['2025 gross profit', 144405.5],
                ['Bike sales volume and mix', 7387.8],
                ['Higher bike unit costs', -28071.48],
                ['Repairs', 8610],
                ['Parts', 1081.8],
                ['Accessories', -1591.5],
                ['2026 gross profit', 131822.12],
              ],
              unit: '$',
              totals: [0, 6],
            },
          ],
        },
      ],
      reasoning:
        "**Considering cost impact analysis**\n\nI'm thinking about charting a waterfall to analyze cost impact and sales contributions by category. It seems I might focus on bikes and their margins versus unit costs. I'll compute this carefully.",
      metadata: {
        usage: {
          inputTokens: 27336,
          outputTokens: 1088,
          totalTokens: 28424,
          reasoningTokens: 53,
          cachedInputTokens: 19481,
        },
        timing: {
          ttftMs: 20003,
          totalMs: 22859,
        },
        firstInputTokens: 3173,
      },
    },
    {
      role: 'user',
      content:
        'When are we busiest? I can only pay for one extra person. Chart it by day, Monday first, and hour.',
    },
    {
      role: 'assistant',
      content:
        '**Put the extra person on Saturday, 10 am–1 pm.** Those are your three busiest hours of the week, averaging **8.9 orders per shift** and accounting for **72% of Saturday orders**. If you can cover only one hour, choose **10–11 am**, the busiest slot at **3.2 orders** on average.\n\n**Thursday, 5–6 pm** is your busiest weekday slot, averaging **2.4 orders**. Saturday’s three peak hours still rank first if you exclude orders marked as online.\n\nThe heatmap starts on Monday and shows average distinct orders per hour from 2 January to 23 December 2026. Sunday had no recorded orders. Order counts show when transactions happen, not how much staff time they take.',
      pythonRuns: [
        {
          id: '957a7166-e906-404b-af07-416e8002add9',
          code: "import pandas as pd\np='bike-shop-sales.csv'\nd=pd.read_csv(p)\nprint(d.shape); print(d.head(9).to_string(index=False));print(d.dtypes); print(d.isna().sum());print('duplicates',d.duplicated().sum())",
          status: 'done',
          output:
            '(4169, 9)\n Order       Date  Time    Category          Item  Qty Price  Cost Payment\n 20411 2025-01-02 16:22       Parts    Brake pads    2 22.00 12.10  Online\n 20412 2025-01-02 17:12       Parts    Brake pads    1 22.00 12.10    Card\n 20413 2025-01-03 12:51 Accessories          Lock    2 45.00 22.50    Cash\n 20414 2025-01-04 10:05     Repairs  Wheel repair    1 45.00 11.25    Cash\n 20415 2025-01-04 10:48     Repairs  Wheel repair    1 45.00 11.25  Online\n 20416 2025-01-04 11:38 Accessories        Helmet    1 59.00 29.50    Card\n 20417 2025-01-04 11:40 Accessories        Helmet    2 59.00 29.50    Card\n 20418 2025-01-04 12:09     Repairs Basic service    1 85.00 21.25    Card\n 20419 2025-01-04 12:28 Accessories        Helmet    1 59.00 29.50    Card\nOrder         int64\nDate            str\nTime            str\nCategory        str\nItem            str\nQty           int64\nPrice           str\nCost        float64\nPayment         str\ndtype: object\nOrder        0\nDate         0\nTime         0\nCategory     0\nItem         0\nQty          0\nPrice        0\nCost         0\nPayment     31\ndtype: int64\nduplicates 14\n',
        },
        {
          id: 'c559f8b3-211b-46b8-a183-39797d8f4fa4',
          code: "a=d.drop_duplicates().assign(Date=lambda t:pd.to_datetime(t.Date));print(a.groupby(a.Date.dt.year).agg(rows=('Order','size'),orders=('Order','nunique'),first=('Date','min'),last=('Date','max')));print(a.Time.str[:2].value_counts().sort_index()); print('Orders with inconsistent timestamps',a.groupby('Order')[['Date','Time']].nunique().gt(1).any(axis=1).sum()); print(a.Payment.value_counts(dropna=False));b=a[a.Date.dt.year.eq(2026)].drop_duplicates('Order').copy(); b['day']=b.Date.dt.dayofweek;b['hour']=b.Time.str[:2].astype(int);print(pd.crosstab(b.day,b.hour)); print(pd.crosstab(b.day,b.hour,values=b.Payment.ne('Online').astype(int),aggfunc='sum'));print(b.groupby('day').Date.nunique());print(pd.Series(pd.date_range(b.Date.min(),b.Date.max())).dt.dayofweek.value_counts().sort_index())",
          status: 'done',
          output:
            '      rows  orders      first       last\nDate                                    \n2025  2022    1786 2025-01-02 2025-12-23\n2026  2133    1876 2026-01-02 2026-12-23\nTime\n09    297\n10    618\n11    639\n12    649\n13    388\n14    382\n15    333\n16    325\n17    524\nName: count, dtype: int64\nOrders with inconsistent timestamps 0\nPayment\nCard      2916\nOnline     644\nCash       564\nNaN         31\nName: count, dtype: int64\nhour  9    10   11   12  13  14  15  16   17\nday                                         \n0     20   22   21   34  43  35  21  20   26\n1     15   11   17   19  15  13  17  20   27\n2     18   26   36   30  35  29  26  21   30\n3     17   23   25   36  19  24  26  33  119\n4     24   22   34   40  34  32  27  28   41\n5     28  164  158  130  54  36  26  19   10\nhour  9    10   11   12  13  14  15  16  17\nday                                        \n0     13   19   19   29  37  32  16  19  24\n1     12    8   13   16  15  11  17  17  25\n2     16   20   31   26  30  26  18  15  20\n3     14   21   22   30  16  21  22  25  99\n4     21   18   30   32  32  28  23  21  33\n5     26  138  125  104  47  32  20  17   8\nday\n0    51\n1    50\n2    51\n3    50\n4    51\n5    51\nName: Date, dtype: int64\n0    51\n1    51\n2    51\n3    50\n4    51\n5    51\n6    51\nName: count, dtype: int64\n',
        },
        {
          id: 'f4e94702-8027-4803-9e94-da23222d9826',
          code: "days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']\ncounts=pd.crosstab(b.day,b.hour).reindex(index=range(7),columns=range(9,18),fill_value=0)\noccurrences=pd.Series(pd.date_range(b.Date.min(),b.Date.max())).dt.dayofweek.value_counts().sort_index()\navg=counts.div(occurrences,axis=0)\nprint('Saturday 10–13:',counts.loc[5,10:12].sum(), 'total Saturday:',counts.loc[5].sum(), 'average:',avg.loc[5,10:12].sum(), 'Thursday 17:',avg.loc[3,17]); print('Known-online exclusion check:', b[b.Payment.ne('Online')].groupby(['day','hour']).size().nlargest(5).to_dict()); print('Saturday hourly averages:',avg.loc[5,10:12].round(1).to_dict())\nplot=avg.round(1).set_axis(days).set_axis([f'{h:02d}:00' for h in avg.columns],axis=1)\nplot.index.name='Day'\nplot.columns.name='Hour starting'\nshow_chart(plot,kind='heatmap',title='Bike shop orders by day and hour (2026)',unit='orders per hour',x_title='Hour starting',y_title='Day')",
          status: 'done',
          output:
            'Saturday 10–13: 452 total Saturday: 625 average: 8.862745098039216 Thursday 17: 2.38\nKnown-online exclusion check: {(5, 10): 138, (5, 11): 125, (5, 12): 104, (3, 17): 99, (5, 13): 47}\nSaturday hourly averages: {10: 3.2, 11: 3.1, 12: 2.5}\n',
          charts: [
            {
              kind: 'heatmap',
              title: 'Bike shop orders by day and hour (2026)',
              x: 'Day',
              series: [
                '09:00',
                '10:00',
                '11:00',
                '12:00',
                '13:00',
                '14:00',
                '15:00',
                '16:00',
                '17:00',
              ],
              rows: [
                ['Monday', 0.4, 0.4, 0.4, 0.7, 0.8, 0.7, 0.4, 0.4, 0.5],
                ['Tuesday', 0.3, 0.2, 0.3, 0.4, 0.3, 0.3, 0.3, 0.4, 0.5],
                ['Wednesday', 0.4, 0.5, 0.7, 0.6, 0.7, 0.6, 0.5, 0.4, 0.6],
                ['Thursday', 0.3, 0.5, 0.5, 0.7, 0.4, 0.5, 0.5, 0.7, 2.4],
                ['Friday', 0.5, 0.4, 0.7, 0.8, 0.7, 0.6, 0.5, 0.5, 0.8],
                ['Saturday', 0.5, 3.2, 3.1, 2.5, 1.1, 0.7, 0.5, 0.4, 0.2],
                ['Sunday', 0, 0, 0, 0, 0, 0, 0, 0, 0],
              ],
              xTitle: 'Hour starting',
              yTitle: 'Day',
              unit: 'orders per hour',
            },
          ],
        },
      ],
      reasoning:
        "**Analyzing data presentation**\n\nI'm considering showing averages for Monday first and possibly omitting Sunday if there's no record. I want to ensure everything excludes known online data and repairs, while still verifying. I'll also look into determining peaks in the dataset.",
      metadata: {
        usage: {
          inputTokens: 9500,
          outputTokens: 825,
          totalTokens: 10325,
          reasoningTokens: 48,
          cachedInputTokens: 7243,
        },
        timing: {
          ttftMs: 11817,
          totalMs: 13601,
        },
        firstInputTokens: 1431,
      },
    },
  ],
};
