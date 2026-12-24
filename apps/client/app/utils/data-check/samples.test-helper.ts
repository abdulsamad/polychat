/* Real files as they were published, for check.test.ts. */

/** How built up each US state is, by FiveThirtyEight (CC BY 4.0, github.com/fivethirtyeight/data). */
export const urbanization = `state,urbanindex
Alabama,9.605935
Alaska,8.735964
American Samoa,11.08593
Arizona,11.29971
Arkansas,9.259444
California,12.19028
Colorado,11.15445
Connecticut,11.40968
Delaware,11.00999
District of Columbia,13.44057
Florida,11.46484
Georgia,10.55233
Guam,11.08593
Hawaii,11.08621
Idaho,9.593634
Illinois,11.62372
Indiana,10.4105
Iowa,9.593525
Kansas,10.12044
Kentucky,9.789536
Louisiana,10.17518
Maine,9.037091
Maryland,11.71105
Massachusetts,11.83973
Michigan,10.80559
Minnesota,10.45684
Mississippi,8.910859
Missouri,10.20212
Montana,8.470226
Nebraska,10.19912
Nevada,11.76972
New Hampshire,9.917139
New Jersey,12.23565
New Mexico,9.896993
New York,12.55857
North Carolina,10.32481
North Dakota,9.054678
Northern Marianas,11.08593
Ohio,10.87687
Oklahoma,9.93928
Oregon,10.71233
Pennsylvania,11.14623
Puerto Rico,11.57168
Rhode Island,11.72124
South Carolina,10.11142
South Dakota,8.728642
Tennessee,10.19729
Texas,11.17488
Utah,10.96281
Vermont,8.843222
Virgin Islands,11.08593
Virginia,10.90625
Washington,11.11933
West Virginia,9.111112
Wisconsin,10.19131
Wyoming,8.256294
`;

/** Donations by companies, with a total at the end. From TidyTuesday 2022-06-07 (CC0, github.com/rfordatascience/tidytuesday). */
export const prideDonations = `Company,Total Contributed,# of Politicians Contributed to,# of States Where Contributions Made
Toyota,601500,7,3
AT&T,307137.52,67,6
Comcast,121350,40,4
Amazon,87900,17,1
FedEx,79700,24,2
State Farm,79550,32,3
General Motors,48500,10,4
Budweiser,45250,24,4
Enterprise,41300,30,6
Jack Daniel's (Brown-Forman),34250,13,1
ConocoPhillips,27502.64,2,1
Walmart,25500,8,3
Chevron,21000,6,2
JPMorgan Chase,11500,3,2
NBC,11000,7,1
PNC,10000,1,1
Bank of America,10000,1,1
Aetna,8250,5,2
Cox Enterprises,6500,6,2
Truist,6000,7,1
Walgreens,4500,6,3
Sysco,4000,2,2
Citigroup,3000,2,2
Capital One,2500,1,1
Microsoft,2000,2,1
Johnson & Johnson,1750,3,3
Trulieve,1000,1,1
Gilead,1000,1,1
Target,500,1,1
Outfront,500,1,1
Grand Total,1604440.16,92,6
`;

/** The Kenyan census of 2019, with spaces after each county. From TidyTuesday 2021-01-19 (CC0). */
export const households = `County,Population,NumberOfHouseholds,AverageHouseholdSize
Kenya   ,47213282,12143913,3.9
Mombasa   ,1190987,378422,3.1
Kwale  ,858748,173176,5
Kilifi  ,1440958,298472,4.8
TanaRiver   ,314710,68242,4.6
Lamu   ,141909,37963,3.7
Taita/Taveta  ,335747,96429,3.5
Garissa   ,835482,141394,5.9
Wajir  ,775302,127932,6.1
Mandera   ,862079,125763,6.9
Marsabit   ,447150,77495,5.8
Isiolo   ,267997,58072,4.6
Meru   ,1535635,426360,3.6
Tharaka-Nithi   ,391303,109860,3.6
Embu  ,604769,182743,3.3
Kitui   ,1130134,262942,4.3
Machakos  ,1414022,402466,3.5
Makueni   ,977015,244669,4
Nyandarua  ,636002,179686,3.5
Nyeri  ,752695,248050,3
Kirinyaga  ,605630,204188,3
Murang'a  ,1053059,318105,3.3
Kiambu   ,2402834,795241,3
Turkana   ,922210,164519,5.6
WestPokot   ,618867,116182,5.3
Samburu  ,307957,65910,4.7
TransNzoia   ,985333,223808,4.4
UasinGishu   ,1152671,304943,3.8
Elgeyo/Marakwet   ,453403,99861,4.5
Nandi  ,883634,199426,4.4
Baringo   ,662760,142518,4.7
Laikipia   ,513879,149271,3.4
Nakuru   ,2142667,616046,3.5
Narok  ,1149379,241125,4.8
Kajiado    ,1107296,316179,3.5
Kericho   ,896863,206036,4.4
Bomet  ,873023,187641,4.7
Kakamega   ,1861332,433207,4.3
Vihiga   ,587189,143365,4.1
Bungoma   ,1663898,358796,4.6
Busia   ,886856,198152,4.5
Siaya  ,989708,250698,3.9
Kisumu   ,1144777,300745,3.8
HomaBay   ,1125823,262036,4.3
Migori   ,1108950,240168,4.6
Kisii   ,1260509,308054,4.1
Nyamira  ,603051,150669,4
NairobiCity   ,4337080,1506888,2.9
`;

/**
 * A table by the US Department of Agriculture (public domain), saved in Windows-1252: titles above it, units
 * below its headings, gaps between groups and notes at the end. From TidyTuesday 2022-01-11.
 */
export const bees = `9,"t","Honey Bee Colonies: Released August 1, 2019, by the National Agricultural Statistics Service (NASS), Agricultural Statistics Board, United States Department of Agriculture (USDA)."
9,"t","Colony Health Stressors with Five or More Colonies \x96 States and United States: July-September 2018"
9,"t","[Percent of colonies affected by stressors anytime during the quarter. A colony may be affected by multiple stressors during the quarter]"
9,"h","","","","","","",""
9,"h","","Varroa","Other pests","","","",""
9,"h","State","mites","and parasites 1/","Diseases 2/","Pesticides","Other 3/","Unknown"
9,"h","","","","","","",""
9,"u","","(percent)","(percent)","(percent)","(percent)","(percent)","(percent)"
9,"d","Alabama",77.5,69.4,0.7,14.6,7.8,6.8
9,"d","Arizona",52.5,2.3,4.5,3.8,15.0,27.6
9,"d","Arkansas",29.9,7.8,0.1,17.6,0.5,0.6
9,"d","California",57.3,6.6,4.5,17.8,12.0,3.6
9,"d","Colorado",72.6,16.6,5.6,2.9,8.5,4.5
9,"d","Connecticut",13.0,-,-,1.4,2.5,1.2
9,"d","Florida",35.0,20.5,4.2,7.6,14.3,9.8
9,"d","Georgia",49.8,20.4,2.4,27.7,6.0,7.2
9,"d","Hawaii",88.3,89.4,0.1,0.1,0.1,-
9,"d","Idaho",83.6,5.4,14.6,26.5,13.8,5.7
9,"d","",,,,,,
9,"d","Illinois",21.2,10.6,2.1,5.1,1.5,7.0
9,"d","Indiana",29.5,12.2,1.4,20.6,5.0,0.5
9,"d","Iowa",29.9,9.8,8.5,0.4,1.9,0.4
9,"d","Kansas",76.8,51.1,6.6,8.0,23.7,7.9
9,"d","Kentucky",47.1,26.5,1.6,1.5,4.5,7.6
9,"d","Louisiana",31.3,29.9,0.2,1.7,1.0,1.6
9,"d","Maine",37.0,1.0,1.1,-,3.5,0.5
9,"d","Maryland",11.7,6.0,0.3,0.6,1.1,3.8
9,"d","Massachusetts",75.9,11.2,10.7,10.1,1.1,10.3
9,"d","Michigan",92.4,13.8,1.1,23.8,19.5,18.6
9,"d","",,,,,,
9,"d","Minnesota",44.5,12.4,6.0,28.4,9.3,8.1
9,"d","Mississippi",25.2,8.6,"(Z)",0.5,7.5,7.2
9,"d","Missouri",18.2,16.9,1.2,1.2,7.5,1.1
9,"d","Montana",43.8,18.5,18.0,6.8,21.8,2.7
9,"d","Nebraska",24.1,3.2,5.9,6.5,4.3,4.0
9,"d","New Jersey",12.3,5.1,0.2,0.1,1.0,0.4
9,"d","New Mexico",-,-,-,12.3,0.4,0.2
9,"d","New York",40.7,20.6,18.6,24.4,22.9,10.2
9,"d","North Carolina",66.0,17.9,11.4,8.4,11.4,3.1
9,"d","North Dakota",52.6,11.5,9.6,10.4,10.9,1.2
9,"d","",,,,,,
9,"d","Ohio",58.9,40.9,2.6,1.3,11.9,1.2
9,"d","Oklahoma",59.6,51.1,0.1,23.5,17.2,23.4
9,"d","Oregon",57.2,2.8,7.0,45.1,10.7,0.8
9,"d","Pennsylvania",23.5,8.1,1.9,1.6,1.7,2.6
9,"d","South Carolina",76.8,53.4,0.7,32.4,7.6,0.9
9,"d","South Dakota",54.7,32.9,3.3,8.5,45.0,1.6
9,"d","Tennessee",70.6,53.2,0.7,13.2,5.6,2.1
9,"d","Texas",18.8,4.4,0.4,6.2,2.8,0.9
9,"d","Utah",34.0,15.5,0.1,0.2,1.0,0.7
9,"d","Vermont",29.3,4.9,4.3,24.1,0.3,-
9,"d","",,,,,,
9,"d","Virginia",39.0,28.5,2.6,7.7,11.6,1.7
9,"d","Washington",7.1,0.6,0.6,2.7,9.9,2.8
9,"d","West Virginia",57.0,52.6,0.3,0.3,6.8,2.1
9,"d","Wisconsin",54.4,32.7,2.6,19.5,6.1,4.3
9,"d","Wyoming",35.4,2.8,2.2,9.0,3.3,4.0
9,"d","",,,,,,
9,"d","Other States 4/",22.8,2.4,1.3,2.9,4.9,0.7
9,"d","",,,,,,
9,"d","United States",53.8,15.2,6.4,15.7,13.9,4.7
9,"c",""
9,"f","-  Represents zero."
9,"f","(Z)  Less than half of the unit shown."
9,"f","1/ Tracheal mites, nosema, hive beetle, wax moths, etc."
9,"f","2/ Includes American and European foulbrood, chalkbrood, stonebrood, paralysis (acute and chronic), kashmir, deformed wing, sacbrood, IAPV, Lake Sinai II, etc."
9,"f","3/ Includes weather, starvation, insufficient forage, queen failure, hive damage/destroyed, etc."
9,"f","4/ Includes data for States not published in this table."
`;
