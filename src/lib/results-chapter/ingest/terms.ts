/** What clinical short forms stand for, and which plain words mean the same: one list for everything that matches a heading to a sentence. */

/** short form = meaning, with "/" between different meanings. */
const SHORT_FORMS = `
mace=major adverse cardiac events
mi ami=myocardial infarction
acs=acute coronary syndrome
stemi=st elevation myocardial infarction
nstemi=non st elevation myocardial infarction
cad ihd=coronary artery disease
ccf chf hf=heart failure
af=atrial fibrillation/arrhythmia
vt vf=ventricular arrhythmia
pci ptca=percutaneous coronary intervention
cabg=coronary bypass surgery
cpb=cardiopulmonary bypass/pump
d2b dtb=door balloon time
lvef ef=ejection fraction/left ventricular function
lv=left ventricular
rv=right ventricular
nyha=heart failure class
bnp ntprobnp=natriuretic peptide
trop=troponin
htn=hypertension
pih=pregnancy induced hypertension
sbp=systolic blood pressure
dbp=diastolic blood pressure
bp=blood pressure
map=mean arterial pressure
hr=heart rate/hazard ratio
rr=respiratory rate/relative risk
cva=stroke
tia=transient ischemic attack/stroke
ich=intracranial hemorrhage
nihss=stroke severity
mrs=rankin/functional outcome/disability
barthel adl=daily activities/functional outcome
gcs=glasgow coma/consciousness
gos gose=functional outcome
dvt=deep vein thrombosis
pe=pulmonary embolism
vte=venous thromboembolism/thrombosis
dm t2dm t1dm=diabetes
gdm=gestational diabetes
fbs fbg fpg rbs grbs ppbs bsl=blood sugar
hba1c a1c=glycated hemoglobin/glycemic control
bmi=body mass index/obesity
wt bw=weight
ht=height
hb hgb=hemoglobin/anemia
hct pcv=hematocrit
tlc wbc=leucocyte white cell count
plt=platelet count
anc=absolute neutrophil count/antenatal care
nlr=neutrophil lymphocyte ratio
plr=platelet lymphocyte ratio
esr=erythrocyte sedimentation rate/inflammation
crp hscrp=c reactive protein/inflammation
pct=procalcitonin
inr=clotting ratio
tsh=thyroid stimulating hormone/thyroid function
t3 t4 ft3 ft4=thyroid hormone
lft=liver function
sgot ast=aspartate transaminase liver enzyme
sgpt alt=alanine transaminase liver enzyme
hbv hbsag=hepatitis b
hcv=hepatitis c
hcc=hepatocellular carcinoma
nafld nash=fatty liver
meld ctp=liver severity score
ckd=chronic kidney disease
aki arf=acute kidney injury/renal failure
esrd eskd=end stage kidney disease
rrt=renal replacement/dialysis
hd=hemodialysis
pd=peritoneal dialysis/progressive disease/parkinson disease
egfr gfr=glomerular filtration rate/kidney function
upcr uacr acr=urine protein ratio/proteinuria
creat scr cr=creatinine/kidney function
uti=urinary tract infection
bph=benign prostatic hyperplasia
psa=prostate specific antigen
los=length of hospital stay
icu itu ccu hdu=intensive care unit
nicu sicu picu=intensive care unit
readm=readmission
mv imv=mechanical ventilation
niv bipap cpap=non invasive ventilation
vap=ventilator associated pneumonia
cap=community acquired pneumonia
hap=hospital acquired pneumonia
ards=acute respiratory distress syndrome
ari alri lrti=acute respiratory tract infection
copd aecopd=chronic obstructive pulmonary disease
fev1=forced expiratory volume/lung function
fvc=forced vital capacity/lung function
pefr pef=peak expiratory flow/lung function
pft=lung function
tb ptb=tuberculosis
mdr=multidrug resistant
spo2 sao2=oxygen saturation
pao2 abg=arterial oxygen gas
o2=oxygen
ics=inhaled corticosteroid
lama=long acting muscarinic antagonist
laba=long acting beta agonist
ssi=surgical site infection/wound infection
bsi clabsi=bloodstream infection
mrsa=resistant staphylococcus
esbl=extended spectrum beta lactamase
cauti=catheter urinary tract infection
hiv plhiv=human immunodeficiency virus
art haart=antiretroviral therapy
sofa qsofa=organ failure/severity
apache saps=severity
ponv=postoperative nausea vomiting
vas nrs=pain score/visual analogue scale
qor=quality of recovery
ga pog=gestational age/general anesthesia
sa sab=spinal anesthesia
ea=epidural anesthesia analgesia
ra=regional anesthesia/rheumatoid arthritis
itm=intrathecal morphine
tap=transversus abdominis plane block
txa=tranexamic acid
ebl=estimated blood loss
prbc prc=transfusion
lscs cs csection=cesarean section
nvd svd ftnd vd=normal vaginal delivery
lbw vlbw=low birth weight
sga iugr fgr=small gestational age/growth restriction
ptb ptd ptl=preterm birth/preterm labor
pprom prom=premature rupture membranes
pph=postpartum hemorrhage
pcos pcod=polycystic ovary syndrome
ivf icsi=in vitro fertilization
ebf=exclusive breastfeeding
nec=necrotizing enterocolitis
rop=retinopathy of prematurity
bpd=bronchopulmonary dysplasia
sam mam=acute malnutrition
laz haz=growth/stunting
waz=growth/weight for age
wlz whz=growth/wasting
muac=arm circumference/nutrition
mna sga=nutritional assessment/nutrition
ca=cancer carcinoma
scc=squamous cell carcinoma
nsclc=lung cancer
os=overall survival
pfs=progression free survival
dfs=disease free survival
rfs efs=recurrence free survival
ttp ttf=time to progression failure
cr=complete response
orr=response rate
pcr=pathological complete response/polymerase chain reaction
kps ecog=performance status
rt xrt=radiotherapy
ct ctx chemo=chemotherapy/computed tomography
ccrt crt=chemoradiotherapy
nact=neoadjuvant chemotherapy
tmz=temozolomide
her2 er pr=receptor status
tnm=tumor stage
hpe histo histopath=histopathology/biopsy
fnac fna=fine needle aspiration cytology
usg us=ultrasound
cect hrct ncct=computed tomography
mri=magnetic resonance imaging
cag=coronary angiography
echo=echocardiography
ecg ekg=electrocardiogram
ogd ugie=endoscopy
ercp=biliary endoscopy
bdi hamd hdrs phq phq9 madrs epds ces=depression score
hama gad gad7 stai bai=anxiety score
hads=anxiety/depression
panss bprs=psychosis symptom score
mmse moca=cognitive score
ptsd=post traumatic stress disorder
adhd=attention deficit hyperactivity disorder
psqi isi ess=sleep quality
qol hrqol sf36 sf12 eq5d whoqol pedsql dlqi eortc=quality of life score
fiq=fibromyalgia impact
mmas morisky=medication adherence
kap=knowledge attitude practice
odi roland=disability/functional outcome
womac koos kss oks=knee function/functional outcome/knee pain
hhs harris=hip function/functional outcome
aofas=ankle function/functional outcome
dash quickdash constant ases=shoulder function/functional outcome
rom=range of motion movement
tka tkr=total knee replacement arthroplasty
tha thr=total hip replacement arthroplasty
orif=open reduction internal fixation/plating
ilm imn im=intramedullary nail
acl=anterior cruciate ligament
oa=osteoarthritis
sle=lupus
bmd=bone mineral density
va bcva=visual acuity
iop=intraocular pressure
cct cst=central thickness
amd=macular degeneration
dr=diabetic retinopathy
dme=diabetic macular edema
cpd=cephalopelvic disproportion
lap=laparoscopic
iv=intravenous
im=intramuscular
sc=subcutaneous
po=oral
abx=antibiotics
chg chx=chlorhexidine
pcm=paracetamol
nsaid=anti inflammatory analgesic
ppi=proton pump inhibitor
bb=beta blocker
acei arb=renin angiotensin inhibitor
hcq=hydroxychloroquine
dex dexa=dexamethasone dexmedetomidine
lmwh=heparin
occ ocp=oral contraceptive
alc etoh=alcohol
ae sae adr=adverse event reaction
fu=followup
preop=preoperative
postop=postoperative
intraop=intraoperative
rx tx ttt=treatment therapy
dx=diagnosis
sx=surgery/symptoms
hx ho=history
fx=fracture
bx=biopsy
op=operation surgery
trach=tracheostomy
vent=ventilator ventilation
hosp=hospital
adm=admission
`;

/** Words that mean the same thing in a study question and in a heading. */
const SAME = [
  "death died dead die dies deceased demise mortality expired fatal fatality survival survived survive survivor survivors alive",
  "stay hospitalization hospitalisation",
  "early immediate prompt within",
  "late delayed delay",
  "control controls placebo sham usual routine standard conventional",
  "recurrence recurred recur recurrent relapse relapsed",
  "treatment therapy regimen drug",
  "surgery operation operative surgical procedure",
  "kidney renal nephropathy",
  "liver hepatic",
  "lung pulmonary respiratory",
  "heart cardiac cardiovascular",
  "arrhythmia arrhythmias fibrillation",
  "brain cerebral",
  "cancer carcinoma malignancy malignant tumor",
  "infection infected infective sepsis",
  "opioid opioids morphine fentanyl",
  "smoking smoker smokers smoke tobacco",
  "steroid steroids corticosteroid dexamethasone prednisolone methylprednisolone",
  "preterm premature",
  "birth delivery delivered born",
  "bleeding hemorrhage bleed",
  "sugar glucose glycemic glycemia",
  "obese obesity overweight",
  "child children pediatric",
  "baby neonate neonatal newborn infant",
  "mother maternal",
  "discharge discharged",
  "nail nailing",
  "plate plating plated",
  "ultrasound ultrasonography sonography",
  "adherence adherent compliance compliant",
  "union healing healed unite united nonunion",
  "swelling edema",
  "teaching education educational training",
  "attendance attended attend",
  "beta metoprolol bisoprolol atenolol carvedilol",
  "statin atorvastatin rosuvastatin",
  "oral orally",
];

const MEANINGS = new Map<string, string[][]>();
for (const line of SHORT_FORMS.trim().split("\n")) {
  const [forms, meanings] = line.split("=");
  for (const form of forms.split(" ")) {
    const known = MEANINGS.get(form) ?? [];
    for (const meaning of meanings.split("/")) {
      const words = meaning.split(" ").map(spelling);
      if (!known.some((k) => k.join() === words.join())) known.push(words);
    }
    MEANINGS.set(form, known);
  }
}
const KIN = new Map<string, string>(SAME.flatMap((line) => line.split(" ").map((word) => [spelling(word), line.split(" ")[0]] as const)));

/** One spelling for British and American forms: haemoglobin/hemoglobin, tumour/tumor, randomised/randomized. */
export function spelling(word: string): string {
  return word
    .replace(/ae(?=m|s|c|d)/g, "e")
    .replace(/oe(?=d|s|m)/g, "e")
    .replace(/our$/, "or")
    .replace(/is(?=(e|ed|es|ing|ation|ations)$)/, "iz");
}

/** The meanings of a short form, each as plain words; none when it is not one. */
export function meaningsOf(word: string): string[][] {
  return MEANINGS.get(word) ?? MEANINGS.get(word.replace(/s$/, "")) ?? [];
}

/** Whether two words say the same thing, allowing for endings, spelling and common synonyms. */
export function sameMeaning(first: string, second: string): boolean {
  const [a, b] = [spelling(first), spelling(second)];
  if (a === b) return true;
  const kin = KIN.get(a);
  if (kin !== undefined && kin === KIN.get(b)) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4) return shorter === 3 && (a === `${b}s` || b === `${a}s`);
  let same = 0;
  while (same < shorter && a[same] === b[same]) same += 1;
  return same >= 4 && same >= shorter - 1 && Math.max(a.length, b.length) - same <= 4;
}
