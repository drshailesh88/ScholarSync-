/**
 * Words that may stand in a table heading: those common in the text and tables of
 * about 390 open-access clinical papers, less the names of people
 * and places. Whatever is not here, and not in the resident's own sheet, question
 * or Methods, does not leave the browser.
 */
export const TABLE_WORDS: ReadonlySet<string> = new Set(
  `
aa abandon abandoned abandonment abbreviation abbreviations abdomen abdominal abduction aberrant abg abilities ability ablation able abnormal
abnormalities abnormality abortion abortions about above abrupt abruption abruptly abscess abscesses absence absent absenteeism absolute absorbable
absorbance absorbed absorption abstinence abstract abstracted abstraction abstracts abundance abundant abuse ac academic accelerate accelerated
accelerates accelerating accept acceptability acceptable acceptance accepted accepting acceptor access accessed accessibility accessible accessing
accession accident accidental accidents accommodate accompanied accompanies accompany accompanying accomplished accordance according accordingly
account accountable accounted accounting accounts accredited accrue accumulate accumulated accumulating accumulation accuracies accuracy accurate
accurately acd ace acei acetabulum acetate acetazolamide acetyl acetylation acetylator ache aches achievable achieve achieved achievement achieves
achieving achondroplasia achromobacter acid acidic acidosis acids acinetobacter acknowledge acknowledged acknowledging aclf acnes acoustic acquire
acquired acquiring acquisition acr acral across act acted acting actinomyces action actionable actions activate activated activating activation active
actively activities activitiy activity acts actual actually acuity acute acutely ad adalimumab adapt adaptation adaptations adapted adapting adaptive
add added addiction adding addition additional additionally additive address addressed addresses addressing adds adduction adenitis adenocarcinoma
adenoid adenoma adenomas adequacy adequate adequately adhere adhered adherence adherent adheres adhering adhesiolysis adhesion adhesions adiposity adj
adjacent adjudicated adjudication adjunct adjunctive adjuncts adjust adjusted adjusting adjustment adjustments adjuvant adjuvants adl administer
administered administering administration administrations administrative administratively admission admissions admits admitted adolescence adolescent
adolescents adopt adopted adopting adoption adopts adrenal adrenergic adult adulthood adults advance advanced advancement advancements advances
advancing advantage advantageous advantages advent adverse adversely advice advise advised advisor advisory advocacy advocate advocated advocates
aerobic aeruginosa aes aesthetic aetiology af affect affected affecting affective affects affiliated affiliations affirm affirms afford affordability
affordable aforementioned after afterload afternoon afterward ag again against agalactiae agar agarose age aged ageing ageism agencies agency agenda
agent agents ages aggravate aggravating aggregate aggregated aggregates aggregation aggressive aggressiveness aging agitation ago agonist agonists
agree agreed agreement agreements agrees ahead ahr aic aid aided aids aih aim aimed aiming aims air airflow airway airways aki al alafenamide alanine
alarm alarming alb albeit albumin alc alcohol alcoholic alcoholism ald aldosterone aldrete alert alerts algorithm algorithms align aligned aligning
alignment aligns alive alkaline all allele alleles allelic allergens allergic allergies allergy alleviate alleviating alliance allied allocated
allocation allogeneic allow allowable allowed allowing allows almost alone along alongside alp alpha already also alt alter alteration alterations
altered altering alternative alternatives alters although altman altogether alvarado alveolar always am ambient ambiguity ambiguous ambulating
ambulation ambulatory amenable amendments american ami amikacin amino aminoglycoside aminoglycosides aminotransferase aml amlodipine ammonium among
amongst amount amounts amoxicillin amphotericin ampicillin amplicons amplification amplified amplifies amplify amplifying amplitude amycolatum
amygdala an ana anaemia anaemic anaerobes anaerobic anaesthesia anaesthesiologist anaesthetic anaesthetics analgesia analgesic analgesics analog
analogous analogue analogues analyse analysed analyser analyses analysing analysis analysts analytic analytical analyze analyzed analyzer analyzers
analyzes analyzing anastomosis anatomic anatomical anatomically anatomy anchored ancova and andintraoperative anecdotal anechoic anemia anesthesia
anesthesiologist anesthesiologists anesthesiology anesthetic anesthetics anesthetist aneurysm angina anginosus angiogenesis angiographic angiography
angioplasty angiotensin angle angulation animal animals anion ankle annealing annotated annotation annotations annual annualised annually annular
annum anomalies anomaly anonymised anonymity anonymized anonymous anonymously anorexia another anova answer answered answering answers antagonist
antagonists antecubital antegrade antenatal anterior anteroposterior anthropometric anthropometry anti antiarrhythmic antibacterials antibiogram
antibiotic antibiotics antibodies antibody anticancer anticipate anticipated anticipating anticipation anticoagulant anticoagulants anticoagulated
anticoagulation antidepressant antidepressants antidiabetic antiemetic antiepileptic antifungal antigen antigenic antigens antihyperglycaemic
antihypertensive antihypertensives antimicrobial antimicrobials antimycobacterials antimycotics antineutrophil antioxidant antioxidants antiplatelet
antiplatelets antiretroviral antirheumatic antiseizure antithrombotic antitumor antiviral antivirals anxiety anxietydisorder any anyinf anyone
anything ao aor aorta aortic aos ap apache apart apgar aphakic apheresis apical apiospermum apnea apnoea apoa apob apoe apolipoprotein apoptosis
apoptotic app apparent apparently appear appearance appeared appearing appears appendectomy appended appendicectomy appendicitis appendix appetite
apples appliance applicability applicable application applications applied applies apply applying appointment appointments appraisal appreciate
appreciation approach approached approaches approaching approp appropriate appropriately appropriateness approval approvals approved approximate
approximately approximation aptt arb arbitrarily arbitrary arc architecture architectures archived archiving are area areas argue argued argues arise
arises arising arithmetic arm armamentarium arms arni arose around arousal arranged arrangements array arrest arrhythmia arrhythmias arrival arrived
arrow arrows artefacts arterial arteries artery arthralgia arthritis arthroplasty article articles articular artifact artifacts artificial
artificially as asa asc ascertain ascertained ascertainment ascites asd aseptic aseptically asian ask asked asking asks asms aspartate aspect aspects
aspergillus asphyxia aspirate aspirated aspirates aspiration aspirin ass assay assays assembled assent assess assessed assesses assessing assessment
assessments assessor assessors assign assigned assigning assignment assignments assigns assist assistance assistants assisted assistive assists
associate associated associates association associations associative assume assumed assumes assuming assumption assumptions assurance assured ast
asterisk asthma astigmatism asymmetry asymptomatic at atbaseline atelectasis atherogenic atherosclerosis atherosclerotic atonic atresia atrial
atrioventricular atrium atrophy atropine attached attachment attack attacks attained attainment attempt attempted attempts attend attendance attended
attendees attending attention attentional attenuate attenuated attenuates attenuating attenuation attest attitude attitudes attitudinal attractive
attributable attribute attributed attributes attributing attribution attrition atypical au auc audible audience audio audiological audiologist
audiometry audit auditory audits augmentation augmented aural aureus auroc author authorities authority authorization authorized authors authorship
autism auto autoantibodies autograft autoimmune autologous automated automatic automatically autonomic autonomous autonomy autopsy autoregressive av
availability available avenue average averaged averagehearing averages averaging avg avibactam avidum avn avoid avoidable avoidance avoided avoiding
avoids awaiting awake awakening awarded aware awareness away axes axial axillary axis azole azoles aztreonam baby bachelor bacilli back backbone
background backgrounds backward bacteria bacterial bacteriuria bad bag bai bal balance balanced balancing balloon ballooned band bands bar barrier
barriers bars barthel bartlett basal basaloid base based baseline baselinedmean basic basis batch battery baumannii bay bays bc bcs bd bdi be bear
bearing beats became because beck become becomes becoming bed beds bedside been before began begin beginning begins begun behalf behavior behavioral
behaviors behaviour behavioural behaviours behind being belief beliefs believe believed believing bell belong belonged belonging belongs below
benchmark benchmarked benchmarking benchmarks beneficial benefit benefited benefits benign benzodiazepines besides best beta better between beverages
beyond bh bi bias biased biases bic bicarbonate bicycle bidi bidirectional bigger biggest bike bilateral bilaterally bile biliary bilingual bilirubin
billion binary bind binder binding binds binomial binopathy bio bioactive biobanking biochemical biochemistry biofilm bioinformatic biologic
biological biologically biologics biology biomarker biomarkers biomass biomechanical biomedical biometric biometry bioprosthetic biopsies biopsy
biopsychosocial bipolar birth births birthweight biserial bishop bisphosphonate bisphosphonates bivariate bla black bladder blame bland blast
blastocyst blastocysts blasts bleeding bleeds blind blinded blinding blindness block blockade blockage blocked blocker blockers blocking blocks blood
bloodstream blue blunt blurred blurring bmi bmjopen bnp board boards bodies body bold bolus boluses bond bone bones bonferroni booked boost boosted
boosting bootstrap bootstrapping border borderline born borne both bothered bothering bothers bothersome bottom bound boundaries boundary bowel box
boxes boys bp bpm brackets bradycardia brain brainstem braking branch branches brand brca break breakdown breakfast breakpoint breakpoints breaks
breakthrough breast breastfeeding breath breathe breathing breathlessness breaths breed breslow brevis bridge bridging brief briefing briefly brier
bright bring brittle broad broadened broader broadly bromage bronchial bronchiectasis bronchitis bronchoalveolar bronchodilator bronchoscope
bronchoscopy broth brought bruising brushing bsa bu buccal bud buddhist budget buffer buffered build building builds built bun bundle bundled bundles
bupivacaine burden burdens burdensome burn burned burning burnout burns bursts business busy but butts buy by bypass bystander ca cab cabg cad
cadaveric caesarean cag calcification calcified calcium calculate calculated calculating calculation calculations calculi calculus calendar calibrated
calibration caliper call called calling calls caloric came campaign campaigns can canal cancellation cancellations cancer cancers candida candidate
candidates candidiasis canisters cannabis cannot cannula cannulation canonical cap capabilities capability capable capacity capillary capita capital
caprae capsular capsule capture captured captures capturing car carbapenem carbapenems carbohydrate carbohydrates carbon carcinoma carcinomas card
cardiac cardio cardiogenic cardiolog cardiologist cardiologists cardiology cardiometabolic cardiomyocytes cardiomyopathy cardioprotective
cardiopulmonary cardiorespiratory cardiothoracic cardiovascular care career careful carefully caregiver caregivers caregiving cares caries caring
carotid carpi carried carrier carriers carries carry carrying cartilage cas cascade cascades case cases castration cat catabolism cataract cataracts
catarrhalis catastrophic catastrophizing catch catchment categorical categories categorised categorization categorized categorizes category cath
catheter catheterisation catheterization catheters cattle caucasian caudal causal causality causally causation causative cause caused causes causing
caution cautious cautiously caveat cavitation cavity cbt cc ccc cci ccu cd ceased cefazolin cefazoline cefepime cefoxitin ceftazidime ceftriaxone
cefuroxime ceiling cell cells cellular cellulitis cemented censored censoring census cent center centered centers centimeters central centralized
centrally centre centred centres centrifugation centrifuged cepacia cephalad cephalomedullary cephalosporins cerclage cerebral cerebrospinal
cerebrovascular cerebrum cereus certain certainly certainty certificate certification certified cervical cesarean cessation cf cfa cfi cfs cg chain
chained challenge challenged challenges challenging chamber chance chances change changed changes changing channel channels chaperone chaperones
chapter chapters character characterise characterised characteristic characteristically characteristics characterization characterize characterized
characterizing characterstics charge charges charlson chart charts check checked checking checklist checklists checkpoint checks chelating chemical
chemiluminescent chemistry chemokines chemoradiotherapy chemotherapeutic chemotherapy chest chewing chf chi chief chiefly child childbearing
childbirth childhood children chlorhexidine chloride choice choices choking cholangiogram cholangiopancreatography cholangitis cholecystectomy
cholecystitis cholecystostomy cholestatic cholesterol choose choosing chorioretinopathy chose chosen christian chromosomal chromosome chronic
chronically chronicity chronological ci cigarette cigarettes cilastatin cingulate ciprofloxacin circ circadian circle circles circuits circular
circularity circulating circulation circulatory circumference circumferential circumflex circumstances cirrhosis cirrhotic cistern cite cited cities
citing citizens city ck ckd claim claims clarification clarified clarify clarifying clarity class classed classes classic classical classification
classifications classified classifier classifies classify classifying clavien clavulanate clavulanic clean cleaned cleaning cleansing clear clearance
cleared clearer clearly cleavage cleft climbing clindamycin clinic clinical clinically clinician clinicians clinicobiological clinicopathologic
clinicopathological clinics clipping cloacae clonal clonazepam clone clonidine clopidogrel close closed closely closer closest closure clot clothing
clots clotting cloud cluster clustered clustering clusters cm cmh cml cmml cn cnn cns cny co coagulase coagulation coagulopathy coated cocaine cochlea
cochran code coded codes coding coefficient coefficients coexist coexistence coexisting cognition cognitive cognitively cohen coherence coherent
cohesion cohesiveness cohort cohortn cohorts coincide coincided coinfected coinfection cold coli colistin collaborate collaboration collaborative
collaboratively collagen collapse collapsed collateral colleagues collect collected collecting collection collections collective collectively
collectors collects college collinearity collision colon colonization colony color colorectal colored colour column columns com coma combination
combinations combinationwith combine combined combines combining come comes comet comfort comfortable coming command commands commenced commencement
comment commented comments commercial commercially comminuted commissioned commitment committee committees common commonest commonly communalities
communality communicable communicate communicated communicating communication communications communities community comobrbidity comorb comorbid
comorbidities comorbidity companion companionship company comparability comparable comparably comparative comparatively comparator comparators compare
compared compares comparing comparison comparisons compartment compartments compatibility compatible compelling compensate compensated compensation
compensatory competence competences competencies competency competent competing competition competitive compiled complaint complaints complement
complementary complemented complementing complements complete completed completely completeness completers completing completion complex complexities
complexity compliance compliant complicaciones complicate complicated complicates complicating complication complications complicações complied
complies comply component components composed composite composition compound compounded compounds comprehensibility comprehension comprehensive
comprehensively comprehensiveness compression comprise comprised comprises comprising compromise compromised compromises compromising compulsive
computational compute computed computer computerized conceal concealment concede conceivable conceived concentrate concentrated concentrating
concentration concentrations concept conception concepts conceptual conceptualisation conceptualization conceptualized conceptually concern concerned
concerning concerns concise conclude concluded conclusion conclusions conclusive concomitant concordance concordant concrete concurrent concurrently
condition conditional conditionally conditioned conditioning conditions conduct conducted conducting conduction conductive condyloma confer conference
conferences conferred conferring confers confidence confident confidential confidentiality confidently configuration configurations confined confirm
confirmadas confirmaron confirmation confirmatory confirmed confirming confirms conflict conflicting conflicts confound confounded confounder
confounders confounding confusion congenital congestion congestive conjugates conjunction conjunctiva connect connected connecting connection
connections connective connectivity connects consanguinity conscious consciousness consecutive consecutively consensus consent consented consenting
consequence consequences consequent consequential consequently conservation conservative conservatively conserved conserving consider considerable
considerably consideration considerations considered considering considers consist consisted consistency consistent consistently consisting consists
consolidated consolidation constant constantly constellatus constitute constituted constitutes constituting constrain constrained constraint
constraints construct constructed constructing construction constructs construed consult consultant consultants consultation consultations consulted
consulting consults consume consumed consumer consumers consuming consumption contact contacted contacts contagious contain contained container
containers containing containment contains contaminated contamination contemporaneous contemporary content contents context contexts contextual
contextualise contextualize conti continent contingency contingent continuation continue continued continues continuing continuity continuous
continuously continuum contraception contraceptive contraceptives contract contraction contradiction contradictory contraindicated contraindication
contraindications contralateral contrary contrast contrasted contrasting contrasts contribute contributed contributes contributing contribution
contributions contributor contributors contro control controlled controller controlling controls controversial convenience convenient conventional
conventions converge converged convergence convergent converges converging conversations conversely conversion convert converted converting cooking
cooperate cooperation cooperative coordinated coordinates coordinating coordination coordinators copd cope copies coping copy cor cord core cormack
corneal cornerstone coronal coronary coronavirus correct corrected correcting correction corrections corrective correctly correlate correlated
correlates correlating correlation correlations correspond corresponded correspondence corresponding correspondingly corresponds corroborate
corroborated corroborates cortex cortical corticosteroid corticosteroids cortisol cortisone corynebacterium cosmetic cost costly costs cot
cotransporter cough could counsel counseling counselled counselling counselors count counted counter counteract counterfactual counterparts counties
counting countries country counts county coupled coupling course courses cousin cov covariables covariance covariate covariates cover coverage covered
covering covers covid cox cpd cpr cr cranial craniotomy crea cream creams create created creates creatine creating creatinine creation credibility
credible cremasteric crepitus crescent crises crisis criteria criterion critical critically criticism crkp cronbach cross crossed crossing crosstalk
crp crrt crucial crude crural cryptorchidism crystal crystalline crystalloid ct ctnt cu cubic cues cuff culinary culprit cultural culturally culture
cultured cultures cumulative curated curation curative cure cured currency current currently curricula curriculum curvature curve curves custom cut
cutaneous cutoff cutoffs cv cvd cvi cy cyanmethemoglobin cycle cycles cycling cyclophosphamide cyclosporine cyst cystic cystoscope cystoscopy cysts
cytokine cytokines cytology cytomegalovirus cytometer cytometry cytopenia cytoplasm cytoplasmic cytotoxic da daily damage damaged damaging
dapagliflozin dark dashed data database databases dataset datasets date dated dates daughter dawn day daybreak daycare days daytime dbil dbp dds de
dead deafness deal dealing death deaths debate debated debilitating debridement debrief debriefing debris decade decades decay deceased
deceasedadjusted decide decided deciding decimal decision decisions decisive declaration declarations declare declared declares decline declined
declines declining decompendation decompensated decompensation decompression decrease decreased decreases decreasing decrement decubitus dedicated
deemed deep deeper deeply default defect defects defense defensible deferasirox deferens deferiprone deferoxamine defers deficiencies deficiency
deficient deficit deficits define defined defines defining definite definition definitions definitive definitively deformities deformity degeneration
degenerative degradation degree degrees dehiscence dehydration dehydrogenase deidentified del delay delayed delaying delays delegated deleted deletion
deliberate deliberately delineate delineated delineation delirium deliver delivered deliveries delivering delivers delivery deliverys delong delta
demand demanding demands dementia demise demographic demographically demographics demography demonstrate demonstrated demonstrates demonstrating
demonstration denaturation dendritic denominator denominators denote denoted denotes dense density dental dentist dentistry dentists dentition denture
department departmental departments departure depend depended dependence dependency dependent depending depends depict depicted depicting depicts
depleted depletion deployed deposited deposition deprescribing depressed depression depressive depressiveepisode deprivation deprived depth
derangements derivation derive derived dermal dermatitis dermatological dermatologists dermatology dermatomal dermatome deruxtecan des desaturation
descending descent describe described describes describing description descriptions descriptive descriptively desenlace deserve desfechos design
designated designation designed designing designs desirability desirable desire desired desorption despite destination destruction destructive
detachment detail detailed detailing details detect detectable detected detecting detection detections deteriorate deteriorated deterioration
determinable determinant determinants determination determine determined determines determining detrimental devastating develop developed developing
development developmental developments develops deviate deviated deviation deviations device devices dexamethasone dexmedetomidine df dfb dfw di
diabetes diabetic diabetics diagnose diagnosed diagnoses diagnosing diagnosis diagnosisyears diagnostic diagnostically diagnostics diagonal diagram
diagrams dialogue dialysis diameter diameters diaphragm diaphragmatic diaphyseal diaries diarrhea diarrhoea diary diastolic dichotomised
dichotomization dichotomized dichotomous diclofenac did didn die died diet dietary dietetic dietitian dietitians diets diff differ differed difference
differences different differential differentially differentiate differentiated differentiating differentiation differently differing differs difficult
difficulties difficulty diffuse diffusion digestive digital digitally digoxin dilatation dilated dilation dilute diluted dilution dimension
dimensional dimensions dimer diminish diminished diminuta dindo dinoprostone diopters dioxide diphosphate diploma dipstick direct directed directing
direction directional directionality directionally directions directly dis disability disabling disadvantage disadvantaged disadvantages disagree
disagreed disagreement disagreements disappeared disc discernible discharge discharged discharges discharging disciplinary discipline disciplines
disclaim disclose disclosed disclosure disclosures discomfort disconnect discontinuation discontinuations discontinue discontinued discontinuers
discontinuing discordance discordant discourage discover discovered discovery discrepancies discrepancy discrete discretion discriminant discriminate
discriminated discriminating discrimination discriminative discriminatory discus discuss discussed discussing discussion discussions disease diseases
disentangle disinterested dislocation disorder disordered disorders disparities disparity dispense dispensed dispensing disperse dispersed dispersion
displaced displacement display displayed displaying displays disposable disposition disproportionate disproportionately disrupt disrupted disruption
disruptions disrupts dissatisfaction dissatisfied dissection disseminated disseminates dissemination dissipated dissociation distal distance distances
distancing distant distinct distinction distinctions distinctive distinguish distinguished distinguishes distinguishing distorted distracted
distraction distress distressing distributed distribution distributional distributions districts disturb disturbance disturbances disturbed diuretic
diuretics diverged divergence divergent diverse diversity diverticulum divide divided dividing divorced dizziness dl dlco dlqi dm dna do doctor
doctoral doctorate doctors document documentation documented documenting documents does doesn dog dogs doi doing dollars dolutegravir domain domains
domestic dominance dominant dominated don donation done donor donors door dopamine doppler dorsal dos dosage dosages dose dosed doses dosing dot dots
dotted double doubled doubling doubts down downloaded downregulated downregulation downstream downward doxycycline dr draft drafted drafting drain
drainage dramatically drastically draw drawing drawn draws dressing dressings drew drift drinker drinkers drinking drinks drive driven driver drivers
drives driving drop dropout dropouts dropped drug drugs dry ds du dual duct ductal due dummy dunn dunnett duplex duplicate duplicated duplicates
duplication durability durable duration durations durbin during dust dvt dwelling dynamic dynamically dynamics dynapenic dysbiosis dysfunction
dysfunctional dysfunctions dysgalactiae dyslipidaemia dyslipidemia dysphagia dysphoric dysplasia dysplastic dyspnea dyspnoea dysregulated
dysregulation dz each ear earlier earliest early ears ease easier easily east eastern easy eat eating ecg echo echocardiogram echocardiographic
echocardiography echoed echogenic echogenicity eclampsia ecog ecological economic economically economics ectopic ed edema edge edges edited editing
edition editor editorial editors edu educate educated educating education educational ef effacement effect effective effectively effectiveness effects
efficacy efficiency efficient efflux effort efforts effusion effusions eg egfr eigenvalues eight either ejaculated ejection elapsed elastic
elastography elbow elderly elected elective electrical electrocardiogram electrocardiographic electrocardiography electrode electrodes
electroencephalography electrolyte electrolytes electronic electronically electrophoresis electrophysiological element elements elevated elevating
elevation elevations eleven elicit elicited eligibility eligible eliminate eliminated eliminates eliminating elimination elsewhere elucidate
elucidated elucidating eluting emailed embarrassed embedded embedding embolic embolism embolization embolus embryo embryos emerge emerged emergence
emergencies emergency emergent emerges emerging emission emm emotion emotional emotions empagliflozin empathy emphasis emphasise emphasised emphasises
emphasising emphasize emphasized emphasizes emphasizing emphysema empirical empirically employ employed employee employees employing employment
employs empty emptying ems en enable enabled enabler enablers enables enabling encephalitis encephalopathy encode encoded encoding encompass
encompassed encompasses encompassing encounter encountered encounters encourage encouraged encouragement encourages encouraging end ended endemic
ending endocan endocannabinoids endocarditis endocrine endocrinological endocrinology endodontic endogenous endometrial endometriosis endometritis
endophthalmitis endoprosthesis endorsed endorsement endoscopic endoscopy endothelial endothelium endotracheal endovascular endpoint endpoints ends
endurance endure energetic energy engage engaged engagement engages engaging engineering engraftment enhance enhanced enhancement enhances enhancing
enlarged enlargement enough enriched enrichment enrol enrolled enrolling enrollment enrollmentyears enrolment ensure ensured ensures ensuring ent
enter enteral entered entering enterobacter enterobacterales enterococcus enterprise enters entire entirely entities entity entries entropy entry
enucleation envelope envelopes environment environmental environments enzymatic enzyme enzymes eos eosin eosinophil eosinophilic eosinophils ephedrine
epicardial epidemic epidemiologic epidemiological epidemiology epidermal epidermidis epidural epigastric epilepsy epileptic epilepticus epileptiform
epinephrine episode episodes episodic epithelial epithelialization epithelium epitope epochs eq equal equally equals equated equation equations
equilibrium equipment equipped equitable equity equivalence equivalent equivalents equivocal er era eras erosion erosions error errors ertapenem
erupted erythema erythematosus erythematous erythrocyte erythrodermic erythropoiesis esbl escalated escalating escalation escherichia esophageal
especially esr essential essentially establish established establishes establishing establishment estancia esteem esterase estimand estimate estimated
estimates estimating estimation estimator estimators estrogen eswl et eta etanercept etc ethambutol ethanol ethical ethically ethics ethnic
ethnicities ethnicity ethoxycarbonyl ethylenediaminetetraacetic etiological etiologies etiology eto euclidean eular euploid euthyroid evacuation evade
evaluable evaluate evaluated evaluates evaluating evaluation evaluations evaluator even evening evenly event events eventual eventually ever every
everyday evidence evidenced evident evolution evolve evolved evolving ex exacerbate exacerbated exacerbates exacerbating exacerbation exacerbations
exact exactly exaggerated exam examination examinations examine examined examines examining example examples exams exceed exceeded exceeding
exceedingly exceeds excellent except exception exceptional exceptionally excess excessive excessively exchange exchangeable excised excision
excitability exclude excluded excludes excluding exclusion exclusions exclusive exclusively excretion excursions executed execution executive exempt
exemption exercise exercises exert exerted exerting exertion exerts exhaled exhausted exhaustion exhibit exhibited exhibiting exhibits exist existed
existence existing exists exit exogenous exome exon exp expand expanded expanding expands expansion expect expectancy expectation expectations
expected expedited expenditure expenditures expense expenses expensive experience experienced experiences experiencing experiential experiment
experimental experiments expert expertise experts expiratory explain explained explaining explains explanation explanations explanatory explicit
explicitly exploration exploratory explore explored explores exploring exponential exported expose exposed exposes exposure exposures express
expressed expressing expression expressions expressors extend extended extending extends extension extensive extensively extensor extent external
externally extra extracapsular extracellular extracorporeal extract extracted extraction extracts extrahepatic extrapolated extrapolation
extrathyroidal extravasation extreme extremely extremes extremities extremity extubation exudate exudation eye eyes fabrication face faced faces
facial facilitate facilitated facilitates facilitating facilitators facilities facility facing fact factor factorial factoring factors factory factual
faculty faecalis faecium fail failed failing fails failure failures faint fair fairly fairness faith fall falling falls false familial familiar
familiarity families family far farm farmer farmers fascia fashion fast fasted faster fasting fat fatal fatalities father fatigue fats fatty favor
favorable favored favoring favour favourability favourable favoured favouring fbg fc fdr fear feared fears feasibility feasible feature features
febrile fecal feces fed federal fedratinib fee feed feedback feeding feel feeling feelings fees feet fell fellows fellowship felt female females
femoral femur fenestrated feno fentanyl ferritin fertility fertilization fetal fetus fev fever few fewer fhc fib fiber fiberoptic fibrate fibre
fibrillation fibrinogen fibroblast fibroblasts fibromyalgia fibroscan fibrosis fibrotic fibrous fidelity field fields fifth fifths fifty figure
figures file files fill filled filling fills filter filtered filtering filters filtration final finalised finalized finally financial financially
financing find finding findings fine finer finger fingers finished finite fio firm first firstly firth fisher fistula fit fitness fits fitted fitting
fitzpatrick five fixation fixator fixed fl flagged flags flame flare flares flashes flat flexibility flexible flexion flexor flight flip floor flora
flow flowchart flu fluctuating fluctuation fluctuations fluid fluids fluorescence fluorescent fluoride fluoroquinolones fluoroscopic fluoroscopy flush
fmc fnac focal foci focus focused focuses focusing foetal fold folds folic follicular follow followed following follows food foods foot for foramen
force forced forceps forces forcing forecast foreign forest fork form formal formalin formalised formally format formation formats formatting formed
former forming forms formula formulas formulate formulated formulating formulation formulations forth forty forward foster fostering found foundation
foundational founded four fourfold fourth fr frac fraction fractional fractionation fractions fracture fractures fragile fragility fragment
fragmentary fragmentation fragmented fragments frail frailty frame framed frames framework frameworks framing free freedom freelance freely
frequencies frequency frequencyaverage frequent frequently fresh friction friedman friend friendly friends from front frontal frontiersin frontline
frozen fruit fruits frustration ft fu fulfill fulfilled fulfilling full fullness fully fumarate fumigatiaffinis fumigatus function functional
functionality functionally functioned functioning functions fund fundamental fundamentally funded funder funders funding funds fungal fungi funnel
further furthermore fusion future fvc für ga gabapentin gad gain gained gaining gains gait gallbladder games gamma gangrene gap gaps garden gas
gastric gastrocnemius gastroenterology gastrointestinal gastroparesis gastroprotective gastrostomy gathered gathering gauge gauze gave gc gcs gdmt gds
gee geisser gel gels gender genders gene genera general generalisability generalisable generalised generalizability generalizable generalization
generalize generalized generalizing generally generate generated generates generating generation generations generative generic genes genetic
genetically genetics genital genome genomic genotype genotypes genotyping gentamicin gentle gently genuine genuinely genus geographic geographical
geographically geography geometric geriatric germline gestation gestational gesturing get getting gfr gg ggo ggt gi gingiva gingival gingivitis girls
github give given gives giving gl gland glands glasgow glass glasses glaucoma glenoid glial glioblastoma glioma gliosis glipizide global globally
globulin glomerular glomeruli glomerulopathies gls glu glucagon glucan glucocorticoid glucocorticoids glucose glucuronosyltransferase glutamyl
glutathione glute glycaemic glycated glycemic glycerol glycolepoetin glycolysis glycoprotein gm gmail go goal goals goes going goiter gold
gonadotropin good goodness got gov governance governed governing government gp gpp grade graded grades gradient gradients grading gradings gradual
gradually graduate graduation graft grafting grafts grained gram grammar granisetron grant granted grants granular granularity granulocyte grapes
graph graphical graphically graphs grateful gratitude gravid gravidity gravity gray great greater greatest greatly green greenhouse grew grey grid
grip gro groin gross ground grounded groundwork group grouped grouping groupings groups groupsx grow growing grown grows growth guarantee guaranteed
guardian guardians guarding guidance guide guided guideline guidelines guides guiding guilt gustilo gut gutkha gy gyiorum gynaecologic gynaecological
gynaecologists gynaecology gynecologic gynecological gynecologists gynecology ha habit habits habitual had hads haematologic haematological
haematology haematoma haematopoiesis haematopoiet haematopoietic haemodynamic haemodynamics haemoglobin haemolytic haemolyticus haemorrhage
haemorrhages haemorrhagic haenszel hair half hallmark hallmarks hamilton hampered hamstring hand handed handle handled handling handover hands happen
happens harbor harbored harboring hard hardware harm harmful harmonics harmonization harmonized harms harvested harvesting has have having hazard
hazardous hazards hb hba hba1c hbv hc hco hct hcv hdl he head headache headaches headedness heads heal healed healing health healthcare healthier
healthy hear heard hearing heart heat heating heatmap heavily heavy height heightened held helmet help helped helpful helping helps hematocrit
hematologic hematological hematology hematoma hematopoietic hematoxylin hematuria hemiarthroplasty hemidiaphragm hemiplegia hemisphere hemodialysis
hemodynamic hemodynamics hemoglobin hemolysis hemorrhage hemorrhagic hemorrhoid hemostasis hemostatic hemothoraces hence hep heparin hepatic hepatitis
hepatobiliary hepatoblastoma hepatocellular hepatocytes hepatology hepatotoxicity heptanedioic her herbal here hereafter hereditary herein heritable
hernia herniation hernioplasty hesitancy heterogeneity heterogeneous heterogeneously heterogenous heteroscedasticity heterozygous hf hfpef hfref hg
hgb hgpp hidden hierarchical hierarchically hierarchy high higher highest highlight highlighted highlighting highlights highly highrisk hill him
hinder hindered hinders hindu hip hippocampal hippocampus hips his hispanic histogram histograms histologic histological histologically histology
histopathologic histopathological histopathologically histopathology historical historically histories history hiv hl hla ho hoarseness hoc hold
holding holds holistic holm holmium home homeostasis homes hominis homogeneity homogeneous homoscedasticity homozygous honest honoraria hop hope hops
horizon horizons horizontal hormonal hormone hormones hosmer hosp hospital hospitalisation hospitalisations hospitalised hospitalization
hospitalizations hospitalized hospitals host hosted hot hour hours house household housewife housewives housing how however hpv hr hrs hs hsa hscrp
hsct html htn http https hub huddle huddles human humanized humans humeral humoral hundred hurrying hybrid hybridization hydramnios hydration
hydrocele hydrochloride hydrogen hydronephrosis hydroureteronephrosis hydroxyvitamin hygiene hyper hyperactivity hyperacusis hyperacute hyperarousal
hyperbaric hyperbilirubinemia hypercalcemia hypercoagulable hyperechoic hyperglycemia hyperglycemic hyperinsulinism hyperkalemia hyperlinks
hyperlipidaemia hyperlipidemia hyperparathyroidism hyperplasia hypersensitivity hypersomnia hypertension hypertensive hyperthyroid hyperthyroidism
hypertonic hypertrophic hypertrophy hypoalbuminemia hypodysplasia hypoechoic hypofractionation hypofunction hypoglycaemia hypoglycemia hypoglycemic
hyponatremia hypoperfusion hypopituitarism hypoplasia hypopnoeas hypotension hypotensive hypothalamic hypotheses hypothesis hypothesised hypothesize
hypothesized hypothetical hypothyroid hypothyroidism hypotonia hypoxemia hypoxia hypoxic hysterectomy ia iatrogenic ibuprofen ic ica icd ice icg ici
ics icu id idc idea ideal ideally ideas ideation identical identically identifiable identification identified identifier identifiers identifies
identify identifying identities identity idiopathic ie if ihc ii iib iii iiia il ild iliac ill illiterate illness illnesses illustrate illustrated
illustrates illustrating illustration illustrative image images imaginable imaging imbalance imbalanced imbalances imipenem immature immaturity
immediate immediately immobilization immortal immune immunity immunization immunoassay immunocompromised immunodeficiency immunoglobulin
immunohistochemical immunohistochemistry immunologic immunological immunomodulatory immunosorbent immunostains immunosuppressants immunosuppressed
immunosuppression immunosuppressive immunotherapy impact impacted impacting impaction impacts impair impaired impairing impairment impairments impairs
impedance impede impedes impending imperative imperfect implant implantation implanted implants implausible implement implementation implemented
implementing implicated implication implications implied implies imply implying importance important importantly imported impose imposed imposes
imposing impossible imprecise imprecision improve improved improvement improvements improves improving impulse imputation imputed imputing in
inability inaccessible inaccurate inactive inactivity inadequate inadvertently inappropriate inappropriately inc incarcerated incentives inception
incidence incidences incident incidental incidentally incidents incision incisional incisions incl include included includes including inclusion
inclusive income incompatible incomplete incompletely inconclusive inconsistencies inconsistency inconsistent inconsistently incontinence incorporate
incorporated incorporates incorporating incorporation incorrect incorrectly increase increased increases increasing increasingly increment incremental
increments incubated incubation indeed independence independent independently indeterminate index indexed indicate indicated indicates indicating
indication indications indicative indicator indicators indices indigenous indigestion indirect indirectly indistinguishable individual individualised
individualized individually individuals indocyanine indolent induce induced induces inducible inducing induction inductive indwelling ineffective
ineffectiveness ineligible inequalities inequality inequities inequity inf infant infants infarct infarction infarcts infeasible infected infection
infections infectious infective infectives infer inference inferences inferential inferior inferiority inferred infertility infiltrate infiltrating
infiltration inflamed inflammation inflammatory inflate inflated inflation inflicted inflow influence influenced influences influencing influential
influenza info inform informal information informational informative informed informing informs infrared infrastructure infrequent infrequently
infused infusion infusions ingestion ingredients inguinal inhabitants inhaled inhaler inherent inherently inherited inhibit inhibited inhibiting
inhibition inhibitor inhibitors inhibitory inhibits inhospital initial initially initiate initiated initiates initiating initiation initiative
initiatives injectable injected injection injections injured injuries injurious injury innate inner innocuum innovation innovative inotropes inotropic
inpatient inpatients input inputs inquiries inquiry inr insect insecurity inserted insertion inside insight insights insignificant insomnia inspected
inspection inspired instability instance instances instead institute instituted institution institutional institutions instrument instrumental
instrumentation instruments insufficiency insufficient insufficiently insula insulin insult insurance insured intact intake integral integrase
integrate integrated integrates integrating integration integrity intellectual intelligence intelligent intended intense intensified intensifying
intensities intensity intensive intent intention intentional intentionally intentions inter interact interacted interacting interaction interactions
interactive intercept intercepts interchangeable interconnected intercurrent interdisciplinary interest interested interesting interests interface
interfere interference interfering interferon interferons intergroup interim interindividual interleukin intermediate intermedius intermittent
internal internalized internally international internationally internet interns interobserver interpersonal interplay interpolar interpolation
interpret interpretability interpretable interpretation interpretations interpreted interpreting interpretive interprofessional interquartile
interrater interrelated interrelationships interrupted interruption interruptions intersection interspace interstitial intertwined interval intervals
intervene intervening intervention interventional interventions interview interviewed interviewees interviewer interviewing interviews intestinal
intimate into intolerance intra intracellular intracerebral intraclass intracranial intraepithelial intramedullary intraobserver intraocular
intraoperative intraoperatively intrapartum intrarater intrathecal intrathecally intraureteral intrauterine intravascular intravenous intravenously
intravitreal intricate intriguing intrinsic introduce introduced introduces introducing introduction intubation intuitive invalid invaluable invasion
invasive invasively invasiveness inventory inverse inversely inversion inversus inverted investigate investigated investigating investigation
investigational investigations investigative investigator investigators investment invitation invitations invited involve involved involvement
involves involving iodine ion ionization ionizing iop ipaq ipsilateral iptw iqr ir iris iron irradiated irradiation irregular irregularities
irrespective irreversible irrigation irritability irritation is ischaemic ischemia ischemic ise islander isn isobaric isoechoic isoform isoforms
isolate isolated isolates isolation isoniazid iss issue issued issues it itch itching item items iteration iterations iterative iteratively its itself
iu iv iva ivb ivt ixekizumab jaundice jaw jeikeium jia jirovecii job jocr joinpoint joint jointly joints journal journals journey judged judgement
judgment judicious jugular jump jumps junction junior jurisdictional just justification justified justify juvenile kap kaplan kappa karnofsky kcal
kdigo keep keeping kellgren kendall kept keratinocyte keratinocytes keratometry keratopathy ketamine key keywords kg kidney kidneys killing killip kin
kinase kind kinesiophobia kinetic kinetics kit kits klebsiella km knee knees knew knots know knowledge known kolmogorov koseri kp kruskal kuppuswamy
kurtosis la lab laba label labeled labeling labelled labels lability labor laboratories laboratory labour labourer labs lacerations lack lacked
lacking lacks lactam lactamase lactams lactate lactation lad laden lag laid lamp landing landmark landmarks landscape language languages lap
laparoscopic laparoscopy laparotomy laptop large largely larger largest laryngeal laryngoscopic laryngoscopy larynx laser last lasted lasting late
latency latent later lateral laterality lateralization laterally latest latex latino latter launched lavage law laws lay layer layers layout ldh ldl
lead leaders leadership leading leads leak leakage lean learn learned learning least leave leaves leaving lectures led left leg legal legally legend
legged legislation legs lehane leisure lemeshow length lengths lengthy lens lentiginous lentulus lesion lesional lesions less lesser lession lessons
let lethal lethality letter letters leucocyte leukaemia leukemia leukocyte leukocytes leukocytosis leukopenia level levels levene leverage leveraged
leverages leveraging levetiracetam levobupivacaine levofloxacin levothyroxine lg lgpp libido libraries library licence licensed lidocaine lie lies
life lifelong lifestyle lifestyles lifetime ligament ligand ligation light lighting lignocaine like likelihood likely likert likewise limb limbic
limbs limit limitation limitations limited limiting limits line lineage linear linearity linearly lines linguistic link linkage linked linking links
lipid lipids lipoprotein lipoproteins liquid liquor list listed listening listing lists literacy literate literature lithotripsy litigation litres
little live lived liver lives living lmmunocompromised ln loa load loaded loading loadings loads lobe lobular lobulated local localised localization
localizations localized locally locate located location locations lock locked locking locoregional locus log logarithm logarithmic logbook logged
logic logical logically logistic logistical logit loneliness long longer longest longevity longitudinal longitudinally look looked looking loop
loosening los loss losses lost lot loudly low lower lowered lowering lowers lowest lp lr lrti lscs lugdunensis lumbar lumen lumenis luminal lumpectomy
lung lunges lungs lupus lv lvef lying lym lymph lymphadenopathy lymphatic lymphoblastic lymphocyte lymphocytes lymphocytic lymphoid lymphoma
lymphopenia mace machine macrocalcification macrocytic macrophage macrophages macular made magnesium magnetic magneto magnification magnitude
magnitudes magnum mail main mainly mainstay maintain maintained maintaining maintains maintenance major majority make makers makes making mal
maladaptive malaise malaria male males malformation malformations malignancies malignancy malignant mallampati malleolar malnourished malnutrition
malperfusion maltophilia maltreatment mammography manage manageable managed manageme management managers manages managing mandate mandated mandatory
maneuver maneuvers manifest manifestation manifestations manifesting manifests manipulation mann manner mantel manual manually manufacturer manuscript
many map mapped mapping mappings maps margarine margin marginal marginally margins marital marked markedly marker markers market marketed marketing
marks marriage married marrow mas mask masked mass masses massive mastectomy master mastoid match matched matches matching material materially
materials maternal maternity mathematical matplotlib matrices matrix matter matters maturation mature max maxillofacial maximal maximise maximize
maximizing maximum may mcg mch mchc mcnemar mcv md mda mdpi mdr me meal meals mealtime mean meaning meaningful meaningfully meanings means meant
measurable measure measured measurement measurements measures measuring meat mechanical mechanically mechanics mechanism mechanisms mechanistic
mechanistically meconium med media medial median medians mediastinal mediate mediated mediates mediating mediation mediator mediators medicaid medical
medically medicamentous medicare medication medications medicine medicines meditation medium medullary meet meeting meetings meets meier melanoma
melatonin meld mellitus member members membership membrane membranes membranous memories memory men menial meningeal meningioma meningitis menopausal
menopause menstrual mental mention mentioned meq mere merely merged merit merits meropenem mesenchymal mesenteric mesh message messages messaging met
meta metabolic metabolically metabolism metabolite metabolites metabolomics metal metaphysis metastases metastasis metastatic meter meters metformin
methadone methicillin method methodological methodologically methodologies methodology methods methotrexate methoxazole methylprednisolone meticulous
metre metric metrics metronidazole metropolitan mets mg mgpp mi mic mice micro microbial microbiological microbiology microbiome microbiota
microbleeds microcalcification microdilution microenvironment micrognathia microinvasive micron micronutrient microorganism microorganisms microplate
microscope microscopic microscopy microstructural microtubule microvascular mid midazolam middle midline midwife midwives might migration mild milder
mildly milestones milieu milk milleri millilitres million millions millisecond mimic mimics min mind mineral mineralocorticoid minerals mini minimal
minimally minimise minimised minimising minimization minimize minimized minimizes minimizing minimum minocycline minor minority mins minus minute
minutes mir mirabilis mirels mirror mirrored mirroring mirrors miscarriage miscellaneous misclassification misclassified misconception misconceptions
misdiagnosis mismatch misoprostol miss missed missense missing missingness misunderstanding misuse mitigate mitigated mitigating mitochondrial mitral
miu mix mixed mixture ml mlr mls mm mmhg mmol mna mo mobile mobilisation mobility mobilization moca modalities modality mode model modeled modeling
modelled modelling models moderate moderately modern modes modest modestly modifiable modification modifications modified modifier modifiers modifies
modify modifying modulate modulated modulates modulating modulation module modules mol molar molars molecular molecule molecules moment momentos
moments mon monarthritis monetary monitor monitored monitoring monitors mono monocentric monoclonal monocyte monocytes monogamy monomicrobial
mononuclear monotherapy monotonic monotonically month monthly months mood morbid morbidities morbidity more moreover morganii morning morphine
morphologic morphological morphology mort mortality most mostly mother mothers motility motion motivated motivation motivational motor motorcycle
motoric mounted mouse mouth move moved movement movements moves moving mpap mrc mri mrs mrsa msk mssa mtc muac much mucosa mucosal mucositis mucus
multi multicenter multicentre multicentric multicollinearity multidimensional multidisciplinary multidrug multifaceted multifactorial multifocal
multiforme multigravida multilevel multilineage multimodal multimorbidity multinational multinodular multinomial multiorgan multiple multiplex
multiplicative multiplicity multiplied multiprofessional multiracial multisite multisystem multivariable multivariableβ multivariate murciano murine
murley muscarinic muscle muscles muscular musculoskeletal muslim must mutant mutation mutational mutations mutual mutually mv mwt my mycin
myelofibrosis myeloid myeloma myeloperoxidase myeloproliferative myocardial myocardium myoclonic myriad myself myth myths na nagelkerke nail nailing
nails naive name named namely names naming narcotics narrative narrow narrowed narrowing nasal nasogastric nasopharyngeal national nationality
nationally nations nationwide native natriuretic natural naturally nature nausea navigate navigating navigation naïve nd ne near nearby nearest nearly
necessarily necessary necessitate necessitated necessitates necessitating necessity neck necrosis necrotic necrotizing need needed needing needle
needs negative negatively negatives negativity negativos neglect negligible neighbor neighboring neither neoadj neoadjuv neoadjuvant neonatal neonate
neonates neoplasia neoplasm neoplasms neoplastic neous nephritis nephrologist nephrologists nephrology nephropathy nephrotic neprilysin nerve nervous
nested net network networks neu neural neuraxial neurobiological neuroblastoma neurocognitive neurodegenerative neuroendocrine neuroimaging
neuroinflammation neuroinflammatory neurologic neurological neurologist neurology neuromuscular neuronal neurons neuropathic neuropathy
neurophysiological neuropsychiatric neurovascular neutral neutropenia neutrophil neutrophils never nevertheless nevi nevus new newborn newborns newer
newly news newspapers next ng nicotine nicu night nighttime nihss nil nine nitric nitrofurantoin nitrogen nitrotyrosine nl nlr nm nmol no noac
nociceptive nocturnal nodal node nodes nodular nodularity nodule nodules noise noisy nomenclature nominal nominally nomogram non nonadherence
nonbiologic noncompliance nonculprit none nonetheless nonfrail noninfarct noninvasive nonlinear nonparametric nonpharmacological nonpregnant
nonresponse nonsignificant nonsmokers nonspecific nonsteroidal nor norepinephrine normal normalisation normalised normality normalization normalize
normalized normalizing normally normative norms north northeastern northern northwest nose nosocomial not notable notably note noted notes noteworthy
nothing noticeable noticeably noticed notification notifications notified noting notion nourished novel novelty novo now npso npv nr nrs nstemi nt
ntprobnp nuance nuanced nuances nuclear nuclei nucleic nucleotide nucleus null nulliparity nulliparous number numbered numberof numbers numeric
numerical numerically numerous nur nurse nurses nursing nutrient nutrients nutrition nutritional nutritionists nuts nyha oa obese obesity object
objective objectively objectives objects obligations oblimin oblique obscure obscures observable observation observational observations observe
observed observer observers obstacle obstacles obstetric obstetrical obstetrician obstetricians obstetrics obstructed obstruction obstructive obtain
obtainable obtained obtaining obvious oc occasional occasionally occasions occipital occlusion occlusions occlusive occult occupation occupational
occupying occur occurred occurrence occurrences occurring occurs ocs oct ocular odds oedema of off offer offered offering offers office officer
officers offices official officials offline offs offset often oil ointments old older oldest oligoarthritis oligohydramnios olive om omega omicron
omission omissions omit omitted omnibus on once oncogenic oncologic oncological oncologist oncologists oncology oncoplastic ondansetron one ones
ongoing onion onions online only onset onsetto onsite onto onward onwards oocytes op opacification opacities opacity opaque opd open opened opening
openly operate operated operates operating operation operational operationalised operationalized operations operative operatively operator operators
ophthalmic ophthalmology opinion opinions opioid opioids opportunistic opportunities opportunity opposed opposing opposite oppression opt opted optic
optical optimal optimally optimisation optimise optimising optimism optimistic optimization optimize optimized optimizing optimum opting option
optional options or oral orally orange orcid order ordered ordering orders ordinal ordinary org organ organic organisation organisational
organisations organised organism organisms organization organizational organizations organized organizing organs orientation oriented orig origin
original originally originated originates originating oropharyngeal ors orthogonal orthopaedic orthopaedics orthopedic orthopedics os osmolarity
osseous osteoarthritis osteochondrosis osteonecrosis osteoporosis osteosynthesis oswestry ota oth other others otherwise otitidis otitis
otolaryngological otolaryngology otologic otological otorhinolaryngological otorhinolaryngology otorrhoea ou our ours out outbreak outcome outcomes
outdoor outer outlet outlier outliers outline outlined outlines outlining outpatient outpatients outperform outperformed outputs outreach outs outset
outside outweigh ovarian ovariectomy ovary over overall overcome overcoming overconfidence overcorrections overdiagnosis overdose overestimate
overestimated overestimating overestimation overexpression overfitting overlap overlapped overlapping overlaps overload overlook overlooked
overlooking overly overlying overnight overrepresented oversight overt overtreatment overuse overview overweight overwhelming overwhelmingly ovulation
owing own ownership oxacillin oxalate oxidative oxide oxidized oximetry oxygen oxygenation oxytoca oxytocin pa pace pacemaker pacific pack package
packages packed packs pacu paediatric paediatrics page pages pai paid pain painful pair paired pairs pairwise palate palliative pallor palmoplantar
palms palpable palpation palsy pan pancreas pancreatic pancreatitis pandas pandemic panel panels pao paper papers papillary papilloma papillomavirus
para paracetamol paradigm paradigms paradox paradoxical paradoxically paraffin parallel parallels parameter parameters parametric paramount paraplegia
parasitic parathyroid parenchyma parenchymal parent parental parenteral parents parietal parity parous parsimonious part partial partially participant
participants participate participated participating participation particle particles particular particularly parties partly partner partners parts
party pasi pass passage passed passing passive password past pastries patch patent path pathogen pathogenesis pathogenic pathogenicity pathogens
pathologic pathological pathologically pathologies pathologist pathologists pathology pathophysiological pathophysiology paths pathway pathways
patient patients pattern patterns paucity pause pavements pay payer paying payment payments pbc pc pca pci pcn pcnl pco pcr pcs pct pd pe peak peaked
peaking peaks pearson pedestrian pediatric peer pegboard pelvic pelvis penalised penalized penalties penalty pending penetrating penetration
penicillin pennation people peptic peptide peptides per perceive perceived perceiving percent percentage percentages percentile percentiles perception
perceptions percutaneous perfect perfectly perforation perform performance performed performer performing performs perfusion perhaps peri
peribronchial pericardial perimenopausal perimenopause perinatal period periodic periodically periodontal periodontitis periods perioperative
peripheral peripherally perirenal peritoneal peritonitis perivascular permanent permanência permeability permission permit permits permitted
permutation peroxidation perpendicular perpetuating persist persisted persistence persistent persistently persisting persists person personal
personalised personality personalize personalized personally personnel persons perspective perspectives pertinent pertinently pfr pg pga ph
phacoemulsification pharmaceutical pharmacist pharmacists pharmacodynamic pharmacokinetic pharmacokinetics pharmacologic pharmacological
pharmacotherapy pharmacy phase phases phenomena phenomenon phenotype phenotypes phenotypic phenotyping phenylephrine phimosis phobia phone phosphatase
phosphate phosphokinase photographs phq physical physically physician physicians physio physiologic physiological physiologically physiology
physiotherapist physiotherapists physiotherapy pi picture piece pieces pigmentation pill pills pilon pilonidal pilot piloted pink pins pioneering
pipeline piperacillin pituitary pivotal pjp place placebo placed placement placenta placental places placing plain plan plane planes plank planned
planning plans plant planticloa plaque plaques plasma plasmid plasmids plastic plasticity plate plateau plateaued platelet platelets plates platform
platforms platinum plausibility plausible plausibly play played playground playing plays pleasure pleiotropic plethysmography pleura pleural plot
plots plotted plotting plr plt plugged plus plwh pmin pmol pn pneumatic pneumococcal pneumocystis pneumonia pneumoniae pneumoperitoneum pneumothorax
po pocket point pointed pointing points pole policies policy policymakers polishing polluted poly polyangiitis polyarthritis polycalycosis polycystic
polyethylene polymerase polymicrobial polymorphism polymorphisms polymyxin polyp polypharmacy polyps polysomnography polytrauma ponv pool pooled
pooling poor poorer poorest poorly pop popcorning popular popularity population populations populous port portable portal portion portions
portosystemic pose posed poses posing position positioned positioning positions positive positively positives positivity possess possessed possesses
possibilities possibility possible possibly post postal postdelivery postdischarge posted posterior posterolateral posters postextubation postgraduate
postmarketing postmenopausal postnatal postoperative postoperatively postpartum postprandial postprocedure posttraining postulated postural posture
potassium potent potential potentially poverty powder power powered powerful ppb pprom ppv pr practicable practical practicality practice practiced
practices practicing practised practising practitioner practitioners pragmatic pragmatically pre preadmission precautions preced precede preceded
precedes preceding precipitate precipitated precipitating precise precisely precision preclinical preclude precluded precludes precluding
preconception precursor pred predb predefined predetermined predict predictable predicted predicting prediction predictions predictive predictor
predictoras predictors predicts predispose predisposing predisposition preditoras prednisolone predominance predominant predominantly predominated
predominating preeclampsia preexisting prefecture prefer preferable preferably preference preferences preferential preferentially preferred preferring
prefrail prefrontal pregestational pregnancies pregnancy pregnant prehospital preliminary preload premature prematurely prematurity premedication
premenopausal premorbid prenatal preoperative preoperatively preparation preparations preparatory prepare prepared preparedness preparing
preponderance preprocessing prerequisite pres prescribe prescribed prescriber prescribing prescription prescriptions presence present presentation
presentations presented presenting presents preservation preserve preserved preserves preserving prespecified pressure pressures presumably presumed
preterm pretest pretested pretesting pretreatment prevalence prevalences prevalent prevent preventable prevented preventing prevention preventive
prevents previa previos previous previously priapism price prices primarily primary primer primers primigravida principal principle principles printed
prior priori priorities prioritisation prioritise prioritised prioritising prioritization prioritize prioritized prioritizing priority priors prisma
privacy private pro proactive proactively probabilidades probabilistic probabilities probability probable probably probe probing problem problematic
problems probnp procalcitonin procedimento procedural procedure procedures proceed proceeded proceeding process processed processes processing
prodromal produce produced producers produces producing product production productivity products profession professional professionals proficiency
profile profiles profiling profit profound profoundly progesterone prognosis prognostic prognostication program programme programmes programming
programs progres progresión progress progressed progresses progressing progression progressive progressively progressão prohibitive proinflammatory
proj project projected projection projections projects proliferation proliferative prolong prolonged prolonging prolongs prominence prominent
prominently promis promise promising promote promoted promoter promotes promoting promotion prompted prompting promptly proms prone prongs pronounced
proof proofreading propagation propensity proper properly properties property prophylactic prophylaxis propionate propofol proportion proportional
proportionality proportionate proportions proposal propose proposed proposes proposing proprietary prospective prospectively prostate prostatic
prosthesis prosthetic protect protected protecting protection protective protects protein proteins proteinuria proteus prothrombin protocol
protocolized protocols proton protrusion prove proved proven proves provide provided provider providers provides providing province provinces
provincial provision provisions proxies proximal proximity proxy pruritus pré ps psa pseq pseudo pseudoexfoliation pseudomonas pseudonymised
pseudonymized pseudoviridinutans psi pso psoriasis psoriatic psqi pss psychiatric psychiatrist psychiatrists psychiatry psychological psychologically
psychologist psychologists psychology psychometric psychometrically psychomotor psychopathological psychopathology psychosocial psychosomatic
psychotherapy psychotic pt ptsd public publication publications publicly publish published publisher pugh pulled pulmonale pulmonary pulmonologists
pulmonology pulse pulsed pulses pump pumps punch punctate puncture punishment pure purely purity purpose purposes purposive purposively pursued
purulent pus pustular pustules put putative pv pyelonephritis pyogenes pyogenic pyrazinamide qi qol qrs qsofa qtc quadrant quadratic quadriceps
quadriplegia quadruple quadruplet qualification qualifications qualified qualifying qualitative qualitatively quality quanta quantifiable
quantification quantified quantifies quantify quantifying quantile quantitative quantitatively quantities quantity quarter quarters quartile quartiles
quasi quercetin queried queries query question questioned questioning questionnaire questionnaires questions quick quicker quickly quiet quintile
quintiles quite quo quote quotes ra race races racial racism radar radial radialis radiation radical radiograph radiographic radiographically
radiographs radiography radiologic radiological radiologically radiologist radiologists radiology radiolucent radiomics radiotherapy raise raised
raises raising ramsay ran random randomisation randomised randomization randomized randomly rang range ranged ranges ranging rank ranked ranking
rankings ranks ranson rapid rapidly rare rarely rarity rash rat rate rateb rated rater rates rather rati rating ratings ratio rational rationale
ratios raw ray rays rbc rca rct rd rdw re reach reached reaches reaching reaction reactions reactive reactivity read readability reader readers
readily readiness reading readings readmission readmissions readmitted reads ready reagent reagents real realistic reality realized really reanalyzed
reason reasonable reasonably reasoning reasons reassessed reassessment reassurance reassuring rebound recalculated recall recanalisation receipt
receive received receiver receives receiving recent recently reception receptive receptor receptors recessive recipient recipients reciprocal
reclassification reclassified recognise recognised recognising recognition recognize recognized recognizes recognizing recommend recommendation
recommendations recommended recommending recommends reconstitution reconstructed reconstruction reconstructive record recorded recording recordings
records recover recovered recovery recreational recruit recruited recruiting recruitment rectal rectus recur recurrence recurrences recurrent
recurring red redistribution redness redox reduce reduced reduces reducing reductase reduction reductions redundant ref refer reference referenced
references referral referrals referred referring refers refill refine refined refinement refinements refining refitted reflect reflected reflecting
reflection reflective reflects reflex reflexive reflexivity reflow reflux reform refraction refractive refractory refrain reframing refusal refused
regard regarded regarding regardless regards regeneration regenerative regimen regimens region regional regionally regions register registered
registers registrar registrars registration registries registry regression regressiondependent regressions regular regularization regularly regulate
regulated regulates regulating regulation regulations regulator regulatory regurgitant regurgitation rehabilitation rehospitalization reimbursed
reimbursement reinforce reinforced reinforcement reinforces reinforcing reintervention rejection relacionadas relapse relapsing relate related
relatedness relates relating relation relational relationship relationships relative relatively relatives relaxation relaxed release released
relevance relevant reliability reliable reliably reliance relied relief relies relieve relieves religion religious reluctance reluctant rely relying
remain remainder remained remaining remains remarkable remarkably remedies remember reminder reminders remission remit remodeling remodelling remote
removable removal remove removed removes removing renal rendered rendering renin renovated rental reoperation reoperations reorganization rep repair
repeat repeated repeatedly repeating reperfusion repetition repetitions repetitive replace replaced replacemen replacement replacements replacing
replicate replicated replicates replication report reported reportedly reporting reports repositioning repository represent representation
representations representative representativeness representatives represented representing represents reproduce reproduced reproducibility
reproducible reproductive request requested requests require required requirement requirements requires requiring requisition requisitions resamples
resampling rescaled rescheduled rescue research researcher researchers resection resembles reservation reserve reserved reserves reservoir resided
residence residency resident residential residents residing residual residuals resilience resistance resistant resolution resolve resolved resolves
resolving resonance resource resources respect respected respectfully respective respectively respiratory respond responded respondent respondents
responder responders responding responds response responses responsi responsibilities responsibility responsible responsive responsiveness rest rested
resting restless restoration restore restored restoring restrict restricted restricting restriction restrictions restrictive restricts restructuring
rests result resultant resulted resulting results resuscitate resuscitation ret retain retained retaining retains retardation retention retest retinal
retinitis retinopathy retire retired retraction retraining retreatment retrieval retrieve retrieved retrognathia retrograde retroperitoneal
retrospective retrospectively retu return returned returning returns revascularization reveal revealed revealing reveals reverse reversed reversible
review reviewed reviewer reviewers reviewing reviews revised revising revision revisions rf rhc rheumatic rheumatica rheumatoid rheumatol
rheumatologic rheumatological rheumatologist rheumatologists rheumatology rhinitis rhinoscopy rho rhythm rhythms rich richer richness ride ridges
rifampicin right rights rigid rigor rigorous rigorously rigour rilpivirine rim ring ringing risankizumab rise risen rises rising risk riska risks
rituximab rivaroxaban rmb rms rmse rmsea road roads robot robotic robust robustly robustness roc rocuronium rolandic role roles rom room rooms root
rooted ropivacaine rotated rotating rotation rotational roughly round rounded rounding rounds route routes routine routinely routines row rows rpm rr
rrb rs rt rule ruled rules ruling run running runs rupture rural rv sa saa sacral sacroiliitis sadness safe safeguard safeguards safely safer safety
sagittal said saline saliva salivary salt salvage same sample sampled samples sampling sarcoma sarcopenia satisfaction satisfactory satisfied
saturated saturation saturations saving savings saw say saying sbp sc scalability scalable scald scale scaled scales scaling scalp scalpel scaly scan
scanned scanner scanners scanning scans scar scarce scarcity scarring scars scatter scattered scenario scenarios schedule scheduled schedules
scheduling schematic scheme schemes schizophrenia school schooling schools science scientific scikit scipy sclerosis sclerotic scooter scope scoping
scorable score scored scores scoring scr screen screened screening screenings screens screw screws scripts scrotal sd sds se seafood sealed search
searched searches searching season seasonal seated seating second secondarily secondary seconds secreted secretion secretions secs section sectional
sections sector sectors secukinumab secular secure secured securely security sedated sedation sedations sedative sedentary sediment sedimentation see
seed seeds seeing seek seeking seeks seem seemed seems seen segment segmental segmentation segmented segments segnis seizure seizures seladelpar
seldom sele select selected selecting selection selective selectively self sella sellar sem semantic semi semiurban send senescence senior seniority
sens sensation sense sensitisation sensitive sensitivities sensitivity sensor sensorineural sensors sensory sent sentinel separate separated
separately separating separation sepsis septal septic septum sequelae sequence sequenced sequences sequencing sequential sequentially serial series
serious serological seroma seronegative serotonin serous serratia serum servant serve served serves service services serving servings session sessions
set sets setting settings seven seventh several severe severely severit severities severity sevoflurane sex sexc sexes sexual sexually sf sfr sglt
shade shaded shaft shaking shall shallow sham shame shape shaped shapes shaping shapiro share shared shares sharing sharp sharply shaving she shear
sheath sheet sheets shift shifted shifting shifts shirt shivering shock shop short shortage shortages shortcomings shorten shortened shortening
shorter shortest shortly shortness shot should shoulder shoulders show showed showing shown shows shr shunt siblings sick sicker sickle sickling side
sided sideroblasts sides sig sign signal signaling signalling signals signature signatures signed significance significancey significant significantly
signifies signposting signs sii sikh silent silver similar similarities similarity similarly simple simpler simplex simplicity simplification
simplified simply simulans simulate simulated simulation simulations simultaneous simultaneously sin since sincerely single singleton sinus sinusitis
sit site sites sitting situ situated situation situational situations six sixfold sixth size sized sizes sjögren skeletal skewed skewness skill
skilled skills skin skip skull sleep sleeping sleeps sleepy sleeved slice slices slides sliding slight slightly slit slope slopes slow slower slowing
slowly small smaller smallest smartphone smartphones smd smear smears smile smirnov smoke smoked smoker smokers smoking smooth smoothed smx snack
snapshot snores snp so social socially societal societies society socio sociocultural sociodemographic socioeconomic socioeconomically socks sodium
sofa soft software sole solely soles solid solitary soluble solution solutions solve solving somatic some someone something sometimes somewhat son
sonographic sonography soon sooner sophisticated sore sorted sought sound sounds source sourced sources south southern sp space spaces span spanned
spanning sparing sparse spatial speak speaker speaking spearman spec special specialised specialist specialists specialized specialties specialty
species specific specifically specification specifications specificities specificity specified specifies specify specifying specimen specimens
spectral spectrometry spectrophotometry spectrum speculate speculative speech speed spent sperm spermatic spherical sphericity spicy spike spinal
spine spiral spiritual spirometric spirometry spleen splenic splenomegaly spline splines splint split spo spoken spondyloarthritis spongiform sponsor
sponsored sponta spontaneous spontaneously sport sports spot spp sppb spray spread spreading spreadsheet spring sputum squamous square squared
squaredtest squares squat squeezed ss ssd st stabilisation stability stabilization stabilize stabilized stabilizers stabilizing stable stacked staff
staffed staffing stage staged stages staging stain staine stained stainer staining stains stair stairs stakeholder stakeholders stand standalone
standard standardisation standardise standardised standardization standardize standardized standardizing standards standing standpoint stands
staphylococcus stapler start started starting starts stasis stat state stated statement statements states static statin stating statins station
stations statistic statistical statistically statistician statisticians statistics statsmodels status statuses stay staye stayed staying stays std
steadily steady steatohepatitis steatosis steatotic steep steeply steering stem stemi stemming stems stenosis stenotrophomonas stent stenting stents
step stepped steps stepwise sterile steroid steroidal steroids stewardship stick stiffness stigma still stillbirth stimulate stimulated stimulates
stimulating stimulation stimuli stimulus stochastically stock stockings stocks stomach stone stones stool stop stopped stopping storage stored storm
story straight straightforward strain strains strand strangulated strata strategic strategically strategies strategy stratification stratified
stratify stratifying stratum streamline streamlined streamlining strength strengthen strengthened strengthening strengthens strengths streptococcus
stress stressed stressors stretch stretching striatum strict stricter strictly stridor striking stringent stroke strokes stromal strong stronger
strongest strongly struck structural structure structured structures struggle struggling stud student students studied studies study studying style
sub subarachnoid subcapsular subcategories subclinical subcortical subcutaneous subcutaneously subcutánea subcutânea subdistribution subdivided
subdomains subgroup subgroups subject subjected subjective subjectivity subjects subluxation submission submissions submit submitted suboptimal
subpopulation subpopulations subscale subscales subsequent subsequently subset subsets subside subsidy substance substances substantial substantially
substantiate substantive substitute substituted substitutes substitution substitutions substrate substrates substudy subthemes subtle subtraction
subtype subtypes subunit success successful successfully successive such sucralfate suction sudden sufentanil suffer suffered suffering sufficient
sufficiently sugar suggest suggested suggesting suggestion suggestions suggestive suggests suicidal suicidality suicide suitability suitable suited
sulbactam sulfamethoxazole sulfate sum summaries summarise summarised summarises summarize summarized summarizes summary summed summing sun sunburn
sunscreen superficial superimposed superior superiority supervised supervising supervision supervisor supervisors supine supplement supplemental
supplementary supplementation supplemented supplements supplied supplies supply support supported supporting supportive supports suppress suppressed
suppresses suppressing suppression suprapubic sure surface surfaces surgeon surgeons surgeries surgery surgical surgically surpassed surpassing
surprising surrey surrogate surrounding surveillance survey surveyed surveys survival survive survived surviving survivor survivors survivorship
susceptibility susceptible suspected suspension suspicion suspicious sustain sustainability sustainable sustained sustaining suture sutures suturing
svd swab swabbed swabbing swabs swallowing sweats sweetened sweets swelling switch switched switching swollen symmetrical symmetry sympathetic
symposium symptom symptomatic symptomatology symptoms synaptic synchronized synchronous syndrome syndromes synergistic synergistically synovial
synovitis syntheses synthesis synthesize synthesized synthetic syphilis syringe system systematic systematically systemic systems systolic sólido ta
table tables tablet tablets tabulation tachycardia tail tailed tailored tailoring take taken takes taking talk talking tall taller tangential tap
tapering target targeted targeting targets tas task tasks taste tau taught taxa taxonomic taxonomy tazobactam tb tbi tbil tbsa tbsp tc tea teacher
teaching team teams tear technical technically technicians technique techniques technological technologies technologists technology teeth telehealth
telemetry telephone tell temperature temperatures template templates temporal temporally temporarily temporary ten tend tended tendencies tendency
tender tenderness tends tenofovir tenosynovitis tension tenth term termed terminal terminated termination terminologies terminology termn terms
territory tertiary tertiles test tested testicular testing tests tetracycline tetracyclines text texture tg th thalamic than thank thanks that thawed
the theatre their them thematic theme themes themselves then theoretical theoretically theories theory therapeutic therapies therapist therapists
therapy there thereafter thereby therefore thermal these thesis they thiazide thick thickening thickness thicknesses thin thing things think thinking
thinner thinners thiol third thirds thirty this thoracic thorax thorough thoroughly those though thought thoughts thread threat threatening threats
three threefold threshold thresholds throat thrombectomy thrombocythaemia thrombocytopenia thromboembolic thromboembolism thrombolysis thrombolytic
thromboplastin thrombosis thrombotic thrombus through throughout throughput thulium thumb thus thyroid thyroidectomy thyroiditis thyroxine ti tibial
tibialis tick tidal tied tier tiered tigecycline tightly tightness tildrakizumab till tilt time timed timeframe timeline timeliness timely timepoint
timepoints times timestamps timi timing tinnitus tip tips tirads tired tiredness tissue tissues title titles titrated titration tjc tlc tli tmp tnf to
toast tobacco tobramycin tocilizumab tocolysis today toe together told tolerability tolerance tolerate tolerated tolerating toll tolvaptan tomatoes
tomography tone tongue too took tool tools tooth top topic topical topics topiramate torsio torsion total totally totals touch toward towards toxic
toxicities toxicity toxins toxoid tp tr trace traceability traced tracheal tracheostomy tracing track tracked tracking tract traction tracts trade
trader tradesman traditional traditionally traffic trail train trained trainee trainees traini training trainings trait traits trajectories trajectory
tramadol tranexamic trans transaminase transcribed transcriptase transcription transcriptional transcripts transdiagnostic transducer transfer
transferability transferable transferase transferred transfers transformation transformations transformed transforming transfused transfusion
transfusions transient transition transitioned transitioning transitions translate translated translates translating translation translational
translations translocation transmission transmitted transmitting transmural transparency transparent transplant transplantation transplanted
transplants transport transportation transported transthoracic transurethral transverse trastuzumab trauma traumatic travel treat treatable treated
treating treatment treatments treats tree trees tremor trend trended trends treptococcus triage trial trialled trials triangular tried trigger
triggered triggering triggers triglyceride triglycerides triiodothyronine trimester trimethoprim trimmed triple tripled trivial trocar tropical
troponin trouble true truly truncated trunk trust trusting trustworthiness truth try tsh tt tubal tube tubeless tuberculosis tubes tubo tubular
tubulointerstitial tukey tumor tumors tumour tumours tuning turbinate turn turnaround turned turning turnover twelve twenty twice twin twins two
twofold tyg tympanic tympanogram type types typical typically typing tyrosine ua ubiquitous ug ul ulcer ulceration ulcerative ulcers ultimate
ultimately ultrasonographic ultrasonography ultrasound ultraviolet um umbilical umol unable unacceptable unadjusted unaffected unanswered
unavailability unavailable unaware unbearable unbiased unbooked uncertain uncertainties uncertainty unchanged unclassified unclear uncomfortable
uncommon uncomplicated unconfirmed uncontrolled uncorrected uncover und under underdiagnosis underestimate underestimated underestimating
underestimation underexplored undergo undergoing undergone undergraduate underlie underline underlines underlying undermine undermining undernutrition
underpowered underrecognized underreporting underrepresentation underrepresented underscore underscored underscores underscoring underserved
understand understandable understanding understood understudied undertake undertaken undertaking underuse underweight underwent undesirable
undetectable undetected undetermined undiagnosed undifferentiated undue unemployed unequal uneven unexpected unexplained unexplored unexposed
unfamiliar unfavorable unfavourable unhealthy unhealty unhelpful unicornuate unidentified unified uniform uniformity uniformly unilateral uninfected
unintended uninterrupted union unipolar unique uniquely unit units univariable univariate univariateβ universal universally university unknown unless
unlike unlikely unmarried unmatched unmeasured unmet unnecessary unnoticed unpaired unplanned unprovoked unpublished unrecognized unrecorded unrelated
unreliable unreported unresolved unresponsive unrestricted unsatisfactory unselected unspecified unstable unstandardized unsuccessful unsuitable
unsupervised unsure untested until untreated unvaccinated unweighted unwilling up upadjusted update updated updates upfront uploaded upon upper
upregulated upregulation upright ups upstream uptake upward urban urbanization urea ureter ureteral ureteric ureteroscope ureteroscopy urethral
urgency urgent urgently uric urinalysis urinary urination urine urogenitalis urolithiasis urological urologists urology uropathy urosepsis urs
urticaria us usability usage use used useful usefulness user users uses using usual usually uterine uterovaginal uterus uti utilisation utilisations
utilised utilising utility utilization utilize utilized utilizes utilizing uveitis va vaccinated vaccination vaccinations vaccine vaccines vacuum
vaginal valid validate validated validating validation validity valproate valuable value valuea valueb valued values valve valves valvular van
vancomycin variability variable variables variance variances variant variants variation variations variceal varices varicose varied varies variety
various vary varying vas vascular vascularity vascularization vasculature vasculitis vasectomised vasoactive vasoconstriction vasodilation vasopressor
vasopressors vast vco ve vector vegan vegetables vegetarian vehicle vein veins velocity venipuncture venoarterial venous ventilated ventilation
ventilator ventilatory ventral ventricle ventricular verbal verbally verbatim verification verified verify verifying version versions versus vertebral
vertical very vessel vessels vestibule vi via viability viable vicious victoria video videonasopharyngolaryngoscopy videos view viewed viewing views
vif vigilance vigilant vigorous violated violation violations violence viral virologic virological virtual virulence virus viruses visceral visibility
visible vision visit visited visiting visits visual visualisation visualised visualization visualize visualized visually vital vitals vitamin vitamins
vitrectomy vitreous vitro vivo vka vl vo vocational voice voiding vol volitional voltage volume volumes volumetric voluntarily voluntary volunteer
volunteers vomiting vows voxel vs vsd vss vulgaris vulnerabilities vulnerability vulnerable wage wai waist wait waiting waitlist waived waiver wake
wald walk walked walking wall wallis want wanted ward wards warfarin warm warning warrant warranted warranting warrants was washout waste wasting
water wave waveform waves way ways wbc we weak weaken weakened weaker weakest weakly weakness weaknesses wealth weaning wear wearable wearing web
website wedge week weekend weekly weeks weigh weighed weighing weight weighted weighting weights welch welfare well wellbeing wells went were west wet
what whatever wheezing when whenever where whereas whereby wherein wherever whether which whichever while whilst whisker whiskers white whitney who
whole whom whose why wide widely widened widening widens wider widespread widowed width wilcoxon wild wilk will willing willingness window windows
wire wise wish wished wishes with withdraw withdrawal withdrawn withdrew withholding within without wk woman women won word worded wording work
workaround worked worker workers workflow workflows workforce working workload workloads workplace works workshop workshops workup world worldwide
worm worn worried worry worrying worse worsen worsened worsening worst worth worthlessness would wound wounds wpai wrist wrists write writing written
wrote www xdr xerostomia xylosoxidans yag year yearly years yeast yellow yes yet yield yielded yielding yields yode yoga you youden young younger
youngest your yourself youth yr yrs yu yuan zero zidebactam zoledronic zone zones zygotes δr ηp μg μl μm μmol
`.trim().split(/\s+/),
);
