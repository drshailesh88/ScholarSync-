/** The sheet's cells, one row per line, separated by tabs. Every patient is invented. */
export const SAMPLE_CELLS = `MASTER CHART - THALASSAEMIA DAY CARE (MADE-UP PATIENTS)

S.No	Name of patient	UHID	Mobile no.	Age (yrs)	Sex	Age at 1st transfusion (months)	Consanguinity	Chelator	Compliance	Splenectomy done	Pre-transfusion Hb (g/dl)	S. Ferritin (ng/ml)	Vit D (ng/ml)	Height (cm)	Height Z score	Short stature	S. Ferritin at 6 months (ng/ml)	Remarks
1	Baby Mango	TH/24/1003	90000 10000	9	F	10	Yes	Deferiprone	Good	0	9.1	1970	22.6	118.2	-1.62	No	1580	
2	Baby Peepal	TH/24/1012	90000 10083	8	F	10	Yes	desferrioxamine	Poor	0	8.0	1983	16.0	112.7	-1.76	No	NA	
3	Master Neem	TH/24/1017	90000 10166	11.5 yrs	M	7	no	Deferasirox	Good	0	9.0	2,360	NA	131.4	-1.51	No	2167	
4	Baby Banyan	TH/24/1024	90000 10249	12	F	6	No	Deferasirox	Good	0	7.1	3295	5.2	126.1	-2.54	Yes	2917	
5	Master Gulmohar	TH/24/1031	90000 10332	8	M	8	no	Deferasirox	Good	0	7.4	2410	7.7	110.4	-2.32	Yes	2121	
6	Baby Jasmine	TH/24/1037	90000 10415	12	F	3	no	DFX + DFP	Poor	0	8.6	3548	5	130.0	-1.9	No	3490	
7	Baby Lotus	TH/24/1042	90000 10498	6.5	F	10	Yes	Deferiprone	GOOD	0	8.2	1069	Awaited	111.5	-0.53	No	1020	
8	Master Marigold	TH/24/1051	90000 10581	8	Male	8	N	Deferiprone	Good	0	7.9 gm	1273	37.3	118.7	-0.74	No	-	
9	Master Tulsi	TH/24/1056	90000 10664	6	M	7	No	Deferiprone	good	0	8.8	1459	13.4	105.7	-1.28	No	1074	
10	Master Champa	TH/24/1065	90000 10747	14	M	9	No	Desferrioxamine	Poor	0	7.8	4240	16.1				3,399	
11	Master Chameli	TH/24/1071	90000 10830	8	M	11	yes	DFX + DFP	Poor	0	8.7	1,600	29.5	117.0	-1.06	No	1520	
12	Baby Kaner	TH/24/1081	90000 10913	14	F	5	No	Deferiprone	Poor 	0	6.6	5634	5	117.3	-5.15	Yes	5130	
13	Master Amla	TH/24/1087	90000 10996	9	M	11	No	Deferiprone	Poor	0	10.1	3010	5	124.6	-0.59	No	3365	hep C +ve
14	Master Jamun	TH/24/1091	90000 11079	12	M	10	No	Desferrioxamine	good	0	8.2	2,490	18.3	131.5	-1.87	No	2110	
15	Master Sheesham	TH/24/1102	90000 11162	11	Male	8	No	Deferiprone	Good	0	8.9	1196	19.4	139.8	0.3	No	1094	
16	Master Teak	TH/24/1106	90000 11245	12	M	24	no	Deferasirox	good	0	9.8	1230	14.9	139.7	-0.54	No	1088	
17	Baby Sandal	TH/24/1112	90000 11328	11	F	12	No	DFX + DFP	Good	0	7.5	670	17.7	130.4	-1.1	No	540	
18	Master Kadamb	TH/24/1120	90000 11411	14	M	5	No	Defrasirox	good	0	7,8	2,570	16.0	137.7	-2.28	Yes	1680	
19	Master Ashok	TH/24/1131	90000 11494	17	M	5	No	Deferasirox	Poor	0	9.4	3160	16.5	142.3	-3.35	Yes	2140	
20	Baby Palash	TH/24/1133	90000 11577	12.5	F	10	N	Deferasirox 	Good	1	8.9	837	22.2	133.0	-1.75	No	NA	
21	Master Bael	TH/24/1140	90000 11660	12	M	4	N	Deferasirox	Good	0	8.8	2280	17.7	133.1	-1.61	No	1550	
22	Baby Imli	TH/24/1147	90000 11743	10	F	8	no	Desferrioxamine	good	0	8.6	1756	24.2	126.7	-0.93	No	NA	
23	Master Guava	TH/24/1157	90000 11826	12 yrs	M	8	Yes	Deferasirox	Good	0	8.3	2210	31.5	134.2	-1.43	No	1572	
24	Baby Papaya	TH/24/1166	90000 11909	15	F	4	Yes	deferasirox	Poor	0	7.3	1847	31.1	130.6	-3.66	Yes	1868	
25	Master Litchi	TH/24/1169	90000 11992	10	m	4	No	Deferasirox	good	0	8.5	1590	19.7	124.1	-1.55	No	1,880	
26	Master Chikoo	TH/24/1178	90000 12075	12 yrs	M	10	Yes	Deferiprone	Poor	0	8.4	6584	not done	112.8	-4.91	Yes	4900	
27	Baby Anar	TH/24/1184	90000 12158	10	F	6	Yes	Defrasirox	Good	0	7.9	2911	-	123.2	-1.56	No	2270	
28	Baby Santra	TH/24/1193	90000 12241	11	F	8	No	DFX + DFP	Poor	1	6.7	3264	6.7	118.6	-3.1	Yes	lost to f/u	
29	Master Angoor	TH/24/1196	90000 12324	16	M	28	Yes	Deferasirox	Good	0	9.4	3677	nil	143.2	-2.67	Yes	3153	
30	Master Kela	TH/24/1208	90000 12407	6	m	9	No	Deferasirox	Good	0	8.7	1720	14.7	97.4	-3.0	Yes	1430	
31	Master Mynah	TH/24/1214	90000 12490	17	M	8	No	Deferasirox	Poor	0	7.8	5722	5	132.1	-4.78	Yes	6610	
32	Baby Koel	TH/24/1217	90000 12573	8	F	6	Yes	DEFERASIROX 	Poor	0	8.7	1262	13.8	113.2	-1.66	No	1225	
33	Master Bulbul	TH/24/1227	90000 12656	11	M	3	No	Deferasirox	Good	0	9.7	1,490	26.2	135.7	-0.39	No	1010	
34	Baby Peacock	TH/24/1232	90000 12739	10	F	14	No	Deferasirox	Poor 	0	8.4	2080	17.4	123.2	-1.56	No	2845	check height again
35	Master Parrot	TH/24/1239	90000 12822	12	Male	8	Yes	DFX+DFP	GOOD	1	9.0	1841	16.4	129.7	-2.16	Yes	1631	
36	Master Heron	TH/24/1250	90000 12905	4	M	12	No	Deferasirox	Poor	0	9.4	2714	18.7	91.6	-2.08	Yes	2,364	
37	Master Egret	TH/24/1252	90000 12988	10 yrs	M	9	N	Deferasirox	Good	0	8.9	1944	16.3	109.3	-4.14	Yes	1465	
38	Baby Kite	TH/24/1261	90000 13071	9	F	5	Yes	Deferiprone	Good	0	8.7	2075	-	119.4	-1.41	No	1210	
39	Master Sparrow	TH/24/1269	90000 13154	3	M	12	Yes	Deferasirox	good	0	9.2	1111	25.7	86.8	-1.98	No	925	
40	Master Robin	TH/24/1274	90000 13237	8 yrs	M	4	no	Deferasirox	good	0	9.1	2,381	13.0	108.5	-2.67	Yes	1970	
41	Master Barbet	TH/24/1280	90000 13320	14	M	6	No	Deferiprone	GOOD	0	90	1768	11.7	137.8	-2.25	Yes	1971	
42	Baby Drongo	TH/24/1290	90000 13403	10	f	4	No	Deferasirox	Good	0	10.0	3010	18.1	133.1	0.19	No	2190	
43	Master Hoopoe	TH/24/1295	90000 13486	6	Male	16	no	Deferasirox	Good	0	9.5	1100	9.2	105.2	-1.38	No	751	
44	Master Lapwing	TH/24/1302	90000 13569	11	M	7	No	DFX + DFP	Good	0	9.3	2,850	23.8	125.2	-2.17	Yes	2400	
45	Master Magpie	TH/24/1312	90000 13652	8	M	8	no	Deferiprone	Poor	0	7.9	1,770	29.0	112.6	-1.91	No	2,088	
46	Master Oriole	TH/24/1320	90000 13735	9	M	9	Yes	Deferasirox	Good	0	9.1	5510	14.2	109.7	-3.3	Yes	5782	
47	Master Quail	TH/24/1327	90000 13818	6	M	10	no	Deferasirox	Good	0	9.3 g/dl	1,202	18.8	104.6	-1.49	No	1240	
48	Baby Swift	TH/24/1329	90000 13901	8	F	11	Yes	DFX + DFP	GOOD	0	9.4	1495	22.1	108.3	-2.61	Yes	1040	
49	Baby Teal	TH/24/1341	90000 13984	12.5	F	7	No	DFX + DFP	Poor 	0	7.8	3635	15.9	127.7	-2.62	Yes	3680	
50	Baby Tern	TH/24/1348	90000 14067	9	F	7	Yes	Deferiprone	poor	0	7.9	1847	23.7	121.8	-0.97	No	2668	
51	Master Munia	TH/24/1352	90000 14150	10	M	7	No	Deferasirox	Poor	0	7.8	4410	6.3	111.9	-3.69	Yes	4751	
52	Baby Pipit	TH/24/1358	90000 14233	16	F	7	Yes	Desferrioxamine	Good	0	8.0	2470	25.0	140.7	-2.71	Yes	2100	
53	Baby Prinia	TH/24/1365	90000 14316	3 yrs	F 	6	N	deferasirox	Good	0	7.7	970	30.2	92.5	-0.56	No	574	
54	Master Ibis	TH/24/1371	90000 14399	17	M	15	Yes	Deferasirox	GOOD	0	7.7	2200	17.8	151.1	-2.11	Yes	lost to f/u	
55	Baby Stork	TH/24/1382	90000 14482	13	F	20	No	Desferrioxamine	GOOD	0	9.2	2700	18.6	130.5	-2.49	Yes	2120	
56	Master Crane	TH/24/1386	90000 14565	13 yrs	M	4	Yes	Deferiprone	Poor 	0	6.9	NA	27.5	136.2	-1.84	No	3,360	
57	Baby Falcon	TH/24/1392	90000 14648	4.5	F	17	No	Deferasirox	GOOD	0	6.7	3100	13.5	91.5	-2.63	Yes	3640	
58	Master Owl	TH/24/1400	90000 14731	12	M	9	no	deferasirox	Good	0	9.1	1070	28.6	140.4	-0.42	No	817	
59	Master Shikra	TH/24/1406	90000 14814	12	MALE	5	No	Deferasirox	Good	0	8.6	1281	24.4	135.4	-1.24	No	1201	shifted to other centre
60	Baby Coot	TH/24/1418	90000 14897	6	F	11	No	Deferasirox	Poor	0	8.4	3,530	5	105.5	-1.25	No	3170	
61	Master Cuckoo	TH/24/1424	90000 14980	6	M	6	Yes	DEFERASIROX 	Poor	0	6.5	1321	19.0	105.6	-1.29	No	1040	
62	Master Dove	TH/24/1427	90000 15063	9	M	7	N	Deferasirox	Good	0	9.3	1100	23.8	126.4	-0.26	No	864	
63	Baby Pigeon	TH/24/1439	90000 15146	10	F	11	No	Desferrioxamine	Good	0	9.2	1324	23.7	128.3	-0.65	No	1150	
64	Baby Roller	TH/24/1443	90000 15229	12	F	10	no	Deferasirox		0	9.2	2928	not done	130.1	-1.89	No	2370	
65	Master Sunbird	TH/24/1450	90000 15312	11	Male	7	No	deferasirox	Poor 	0	10.5	3230	32.1	136.2	-0.3	No	2410	
66	Master Tailor	TH/24/1460	90000 15395	16 yrs	M	6	No	Deferasirox	Poor	0	7.3	3,030	14.4	135.8	-3.73	Yes	3718	
67	Master Thrush	TH/24/1467	90000 15478	12	M	11	No	Deferiprone	Good	0	7.8	1700	18.7	132.2	-1.76	No	NA	
68	Master Wagtail	TH/24/1471	90000 15561	17	M	6	No	Deferiprone	Good	0	5.6 g/dl	3,468	16.3	138.2	-3.92	Yes	2794	
69	Master Warbler	TH/24/1480	90000 15644	13.5	MALE	9	No	Deferasirox	Poor	0	9.2	2410	9.4	136.2	-2.18	Yes	3080	
70	Baby Avocet	TH/24/1487	90000 15727	12	F	7	No	Deferasirox	GOOD	0	9.5	3220	11.9	124.6	-2.78	Yes	2252	
71	Baby Babbler	TH/24/1491	90000 15810	6	F	NK	No	deferasirox	Poor	0	6.8	2,839	6.4	98.0	-2.8	Yes	1952	
72	Baby Bittern	TH/24/1498	90000 15893	10	F	4	No	Deferasirox	good	0	9.2	1892	-	132.4	0.07	No	1139	
73	Master Cormorant	TH/24/1504	90000 15976	10	M	7	No	DFX + DFP	Poor	0	8.6	4618	12.9	114.1	-3.3	Yes	4,421	
74	Master Godwit	TH/24/1511	90000 16059	12	M	8	N	Deferiprone	Good	0	8.5	3400	24.9	128.2	-2.4	Yes	NA	
75	Baby Jacana	TH/24/1522	90000 16142	11 yrs	F	9	No	DFX + DFP	GOOD	0	8.4 gm	1310	6.9	131.6	-0.88	No	1,538	
76	Master Minivet	TH/24/1529	90000 16225	12	M	8	No	Deferasirox	Good	1	9.7	1563	27.1	136.3	-1.1	No	1,254	
77	Master Nuthatch	TH/24/1537	90000 16308	6	M	11	No	Deferiprone	Poor	0	7.4	1130	8.1	111.3	-0.11	No	1100	on GH
78	Baby Pelican	TH/24/1542	90000 16391	13	F	9	No	Deferasirox	Good	0	9.6	3687	13.6	136.3	-1.57	No	2842	
79	Master Plover	TH/24/1548	90000 16474	3	Male	12	N	Deferasirox	Good	0	9.9 g/dl	550	21.7	92.3	-0.61	No	396	
80	Baby Shrike	TH/24/1557	90000 16557	8	F	13	No	deferiprone	Good	0	7.9	901	16.4	112.3	-1.84	No	961	
81	Master Skylark	TH/24/1564	90000 16640	9	M	12	No	Deferasirox	Poor	0	8.9	2318	15.0	121.9	-1.09	No	1670	
82	Master Snipe	TH/24/1572	90000 16723	10	M	7	Y	deferasirox	Good	0	8.0	2260	20.8	124.2	-1.53	No	1670	
83	Master Starling	TH/24/1574	90000 16806	8	M	14	No	DFX + DFP	Good	0	7.7	1140	-	122.0	-0.11	No	835	
84	Master Swallow	TH/24/1581	90000 16889	7	M	8	No	DEFERASIROX 	Poor	0	6.6	2260	17.1	106.1	-2.22	Yes	2060	
85	Master Treepie	TH/24/1589	90000 16972	14	M	9	No	Deferasirox	Poor	0	8.4	4785	15.1	120.2	-4.94	Yes	5210	
86	Baby Whimbrel	TH/24/1597	90000 17055	9	F	16	N	Desferrioxamine	Poor	0	9.3	3370	15.0	121.0	-1.11	No	2621	
87	Baby Woodpecker	TH/24/1602	90000 17138	13	F	14	Yes	Deferasirox	Poor	0	9.1	3035	21.1	127.1	-3.03	Yes	2520	
88	Master Kestrel	TH/24/1611	90000 17221	10	M	11	yes	Deferiprone	Good	0	8.5	1,574	18.7	129.8	-0.56	No	1293	
89	Master Osprey	TH/24/1618	90000 17304	7.5	M	11	Yes	Deferasirox	Good	0	8.9	1527	19.1	105.3	-2.84	Yes	781	
90	Baby Harrier	TH/24/1626	90000 17387	8	F 	14	No	Deferasirox	good	0	7.8	2725	13.4	113.1	-1.69	No	2282	
91	Master Flamingo	TH/24/1635	90000 17470	6	M	8	Yes	Deferasirox	Poor	0	8.8	3475	NA	100.9	-2.28	Yes	3041	
92	Master Myna	TH/24/1637	90000 17553	15 yrs	M	6	Yes	Deferasirox	Poor	0	7.0	4,330	NA	128.3	-4.28	Yes	4,050	

	Average			10.3							8.4	2440
	M = Male, F = Female
	Splenectomy: 0 = No, 1 = Yes`;
