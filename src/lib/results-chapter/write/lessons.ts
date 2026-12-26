/** What each method is, in plain words, with likely viva questions. Numbers come later, in teaching.ts. */

export interface Lesson {
  name: string;
  what: string;
  assumes: string;
  /** The one thing people get wrong when reading it. */
  caution: string;
  viva: { question: string; answer: string }[];
}

const P_VALUE = {
  question: "What does a P value mean?",
  answer:
    "It is the chance of seeing a difference at least this large in the sample if there were truly no difference in the population. It is not the chance that the null hypothesis is true, and it does not tell you how big or how important the difference is.",
};
const CI = {
  question: "Why report a confidence interval as well as the P value?",
  answer:
    "The interval gives the range of true values that fit the data, so it shows both the size of the effect and how precisely it was measured. A P value alone shows neither.",
};
const NORMALITY = {
  question: "How was normality checked?",
  answer:
    "In each group separately. In groups of up to 50 the Shapiro-Wilk test was used. In larger groups the shape (skewness and kurtosis) counted as well, because with many patients Shapiro-Wilk flags harmless departures, and the central limit theorem protects tests of means.",
};
const MULTIPLE = {
  question: "Why correct for multiple comparisons?",
  answer:
    "Each test at the 5% level has a 1 in 20 chance of a false positive. With many tests those chances add up, so a correction keeps the overall chance of any false positive near 5%.",
};

export const LESSONS = {
  describe: {
    name: "Descriptive statistics",
    what: "Descriptive statistics summarise the patients without testing anything. Bell-shaped measurements are given as mean ± standard deviation (SD), skewed ones as median with the interquartile range (IQR), and categories as number and percentage.",
    assumes: "The mean and SD describe a variable well only when it is roughly symmetrical.",
    caution: "The SD describes how much patients differ from each other. It is not a measure of how precisely the mean is known; that is the standard error.",
    viva: [
      { question: "When do you use the median instead of the mean?", answer: "When the values are skewed or have outliers, such as hospital stay or CRP. A few extreme values pull the mean but hardly move the median." },
      { question: "What is the difference between SD and SEM?", answer: "The SD shows the spread of individual patients. The SEM is the SD divided by the square root of n and shows how precisely the mean is estimated. Patient characteristics should be described with the SD." },
      { question: "What is the interquartile range?", answer: "The range from the 25th to the 75th percentile: it holds the middle half of the patients." },
    ],
  },
  students_t: {
    name: "Student's t test",
    what: "The unpaired (Student's) t test compares the means of two separate groups. It divides the difference between the means by the standard error of that difference; a large ratio means the difference is hard to put down to chance.",
    assumes: "The two groups are independent, the values are roughly normal within each group, and the two variances are similar.",
    caution: "A small P value says a difference probably exists, not that it matters to patients. Look at the size of the difference and its interval.",
    viva: [
      { question: "Why a t test and not a z test?", answer: "The population SD is unknown and is estimated from the sample. The t distribution allows for that extra uncertainty. With large samples the two give the same answer." },
      { question: "What are the assumptions of the unpaired t test?", answer: "Independent observations, roughly normal values in each group, and similar variances. If the variances differ, Welch's version is used." },
      NORMALITY, P_VALUE, CI,
    ],
  },
  welch_t: {
    name: "Welch's t test",
    what: "Welch's t test compares the means of two separate groups without assuming that they have the same variance. It works like Student's t test but uses each group's own variance and adjusts the degrees of freedom.",
    assumes: "The two groups are independent and the values are roughly normal within each group. Equal variances are not needed.",
    caution: "Its degrees of freedom are usually not a whole number. That is correct and not an error.",
    viva: [
      { question: "Why Welch's test rather than Student's?", answer: "Equal spread could not be assumed: Levene's test was significant, or one SD was more than twice the other, or a very small group was compared with a large one. Student's test pools the variances and can then give a misleading P value, mostly when the group sizes also differ." },
      { question: "What do you lose by using Welch's test when the variances are in fact equal?", answer: "Almost nothing: a very small amount of power." },
      NORMALITY, P_VALUE, CI,
    ],
  },
  mann_whitney: {
    name: "Mann-Whitney U test",
    what: "The Mann-Whitney U test (also called the Wilcoxon rank-sum test) compares two separate groups using ranks instead of the values themselves. It asks whether patients in one group tend to have higher values than those in the other.",
    assumes: "The two groups are independent and the values can be put in order. It does not need a normal distribution.",
    caution: "It compares whole distributions. It is a test of medians only if the two distributions have the same shape.",
    viva: [
      { question: "Why was a non-parametric test used?", answer: "The values were not normally distributed in at least one group, or the variable is an ordered score, so comparing means could mislead. Ranks are not affected by outliers." },
      { question: "Does the Mann-Whitney test compare medians?", answer: "Strictly it compares the ranks, that is, whether a random patient from one group tends to have a higher value than one from the other. It compares medians only when the two distributions have the same shape." },
      { question: "What is its drawback?", answer: "It has slightly less power than the t test when the data really are normal, and it does not directly give a difference between means." },
      P_VALUE,
    ],
  },
  anova: {
    name: "One-way ANOVA",
    what: "One-way analysis of variance compares the means of three or more separate groups in a single test. It compares the variation between the groups with the variation within them; their ratio is F.",
    assumes: "The groups are independent, the values are roughly normal within each group, and the variances are similar.",
    caution: "A significant F says that at least one group differs. It does not say which; the post hoc comparisons do.",
    viva: [
      { question: "Why not do several t tests?", answer: "With three groups there are three t tests, and the chance of at least one false positive rises to about 14%. ANOVA asks one question at the 5% level." },
      { question: "What is a post hoc test?", answer: "A pairwise comparison made after the overall test, with a correction for making several comparisons, to find which groups differ." },
      { question: "What does F measure?", answer: "The variance between the group means divided by the average variance inside the groups. If the groups do not differ, F is close to 1." },
      NORMALITY,
    ],
  },
  welch_anova: {
    name: "Welch's ANOVA",
    what: "Welch's ANOVA compares the means of three or more separate groups without assuming equal variances. Groups with less variation and more patients are given more weight.",
    assumes: "The groups are independent and the values are roughly normal within each group.",
    caution: "Like ordinary ANOVA, it says that some group differs, not which. The Games-Howell comparisons that go with it do not assume equal variances either.",
    viva: [
      { question: "Why Welch's ANOVA rather than the usual one?", answer: "The groups could not be assumed to have equal spread: Levene's test was significant, or one SD was more than twice another, or a very small group was compared with a large one. The usual F test can then give too many or too few false positives." },
      { question: "Which post hoc test goes with it?", answer: "Games-Howell, because it also does not need equal variances or equal group sizes." },
      { question: "What does Levene's test check?", answer: "Whether the spread is the same in all groups. A P value below 0.05 suggests that it is not." },
    ],
  },
  kruskal: {
    name: "Kruskal-Wallis test",
    what: "The Kruskal-Wallis test compares three or more separate groups using ranks. It is the version of the Mann-Whitney test for more than two groups.",
    assumes: "The groups are independent and the values can be put in order. It does not need a normal distribution.",
    caution: "A significant result says that at least one group tends to have higher or lower values. The pairwise comparisons show which.",
    viva: [
      { question: "What is the parametric counterpart of the Kruskal-Wallis test?", answer: "One-way ANOVA." },
      { question: "Which post hoc test follows it?", answer: "Dunn's test, with a correction for the number of comparisons. It uses the same ranks as the overall test." },
      MULTIPLE, P_VALUE,
    ],
  },
  chi_square: {
    name: "Chi-square test",
    what: "The chi-square test compares proportions between groups. It works out how many patients would be expected in each cell of the table if the two variables were unrelated, and measures how far the observed counts are from that.",
    assumes: "Each patient is counted once, and the expected counts are large enough: none below 5 in a two-by-two table, and in larger tables at least 80% of cells at 5 or more and none below 1.",
    caution: "It shows whether there is an association, not how strong it is or what causes it.",
    viva: [
      { question: "When can you not use the chi-square test?", answer: "When the expected (not the observed) counts are small, usually below 5. Fisher's exact test is used instead. It also cannot be used for paired data; McNemar's test is for that." },
      { question: "What is Yates' correction?", answer: "A continuity correction for two-by-two tables. It makes the test more cautious. It is often thought too cautious, so whether it was used should always be stated." },
      { question: "How are the degrees of freedom worked out?", answer: "Rows minus one, multiplied by columns minus one. A two-by-two table has one." },
      P_VALUE,
    ],
  },
  fisher: {
    name: "Fisher's exact test",
    what: "Fisher's exact test compares proportions between groups when the numbers are small. It calculates the exact probability of the table, and of every table at least as extreme, with the row and column totals held fixed.",
    assumes: "Each patient is counted once. There is no minimum expected count.",
    caution: "With few patients the test has little power, so a P value above 0.05 is weak evidence that the groups are alike.",
    viva: [
      { question: "Why Fisher's test and not chi-square?", answer: "Some expected counts were below 5. The chi-square P value is an approximation that is unreliable there; Fisher's is exact." },
      { question: "Why does Fisher's test have no test statistic?", answer: "It calculates the P value directly from the possible tables, so there is no chi-square value to report." },
      P_VALUE,
    ],
  },
  paired_t: {
    name: "Paired t test",
    what: "The paired t test compares two measurements made on the same patients, such as before and after treatment. It works on each patient's own change and asks whether the average change differs from zero.",
    assumes: "The changes are roughly normally distributed. The measurements themselves need not be. The patients are independent of each other.",
    caution: "Without a control group, a change after treatment may be due to time, natural recovery or regression to the mean, not the treatment.",
    viva: [
      { question: "Why a paired and not an unpaired test?", answer: "The two values come from the same patient. Pairing removes the differences between patients, which makes the test more sensitive, and an unpaired test would wrongly treat them as different people." },
      { question: "What must be normally distributed?", answer: "The differences within patients, not the before and after values." },
      { question: "What is regression to the mean?", answer: "Patients chosen because a value was extreme tend to have a less extreme value next time, even without treatment. Only a control group can separate this from a real effect." },
      CI,
    ],
  },
  one_sample_t: {
    name: "One-sample t test",
    what: "The one-sample t test compares the mean of one group of patients with a fixed value, such as a published mean. It divides the difference by the standard error of the mean.",
    assumes: "The patients are independent and the values are roughly normal, or the sample is large. The published value is taken as exact.",
    caution: "A difference from a published value may come from different patients, methods or times, not from the disease or treatment. There is no control group here.",
    viva: [
      { question: "Why not an unpaired t test?", answer: "Only the published mean is available, not the values of the patients it came from. If the published SD and number of patients are known, a two-sample test from those summaries would also allow for the uncertainty of the published mean." },
      { question: "What is the weakness of comparing with a published norm?", answer: "The people in the published study may differ in age, sex, region or how the measurement was made. Any of these can cause the difference." },
      P_VALUE, CI,
    ],
  },
  one_sample_signed_rank: {
    name: "One-sample Wilcoxon signed-rank test",
    what: "The one-sample Wilcoxon signed-rank test compares one group of patients with a fixed value, using the ranks of each patient's difference from it. It is used in place of the one-sample t test in small samples that are not normally distributed.",
    assumes: "The patients are independent, and their differences from the value are spread roughly evenly on both sides. The published value is taken as a median.",
    caution: "If the published value is a mean and the values are skewed, the two are not the same thing, and a difference may show only that. Look for a published median.",
    viva: [
      { question: "What does this test compare?", answer: "The middle of these patients' values with the published value. It does not test the mean." },
      { question: "What is the weakness of comparing with a published norm?", answer: "The people in the published study may differ in age, sex, region or how the measurement was made. Any of these can cause the difference." },
      P_VALUE,
    ],
  },
  one_sample_proportion: {
    name: "One-sample test of a proportion",
    what: "This test compares the proportion of patients in one category with a fixed value, such as a published prevalence. The exact version adds up the binomial probabilities of every result as unlikely as the one seen.",
    assumes: "The patients are independent, and the published proportion is taken as exact.",
    caution: "A difference from a published proportion may come from different patients or definitions. Check that the published study defined the category in the same way.",
    viva: [
      { question: "Why the exact binomial test?", answer: "It holds for any number of patients. The z test relies on a normal approximation, which is poor when few patients are expected in one category." },
      { question: "What is the weakness of comparing with a published norm?", answer: "The people in the published study may differ in age, sex, region or how the condition was defined. Any of these can cause the difference." },
      P_VALUE, CI,
    ],
  },
  wilcoxon_signed_rank: {
    name: "Wilcoxon signed-rank test",
    what: "The Wilcoxon signed-rank test compares two measurements made on the same patients using the ranks of their changes. It is used in place of the paired t test when the changes are not normally distributed.",
    assumes: "The patients are independent and the changes are spread roughly evenly around their median.",
    caution: "Patients with no change are left out of the ranking, so the test may rest on fewer patients than the table shows.",
    viva: [
      { question: "How is it different from the Mann-Whitney test?", answer: "The signed-rank test is for paired values from the same patients. The Mann-Whitney test is for two separate groups." },
      { question: "Why not use the paired t test?", answer: "The changes were skewed or had outliers, and a few extreme patients could have decided the result." },
      P_VALUE,
    ],
  },
  mcnemar: {
    name: "McNemar's test",
    what: "McNemar's test compares two yes/no results from the same patients, such as a symptom before and after treatment. Only patients whose answer changed carry information; it asks whether as many changed one way as the other.",
    assumes: "The two results come from the same patients, and the patients are independent of each other.",
    caution: "The ordinary chi-square test must not be used here, because each patient appears twice.",
    viva: [
      { question: "What are discordant pairs?", answer: "Patients whose two answers differ: yes then no, or no then yes. Patients who gave the same answer twice say nothing about change." },
      { question: "When is the exact version used?", answer: "When there are few discordant pairs, usually fewer than 25. It uses the binomial distribution instead of an approximation." },
      { question: "Why not chi-square?", answer: "Chi-square needs independent observations, and two answers from one patient are not independent." },
    ],
  },
  cochran_q: {
    name: "Cochran's Q test",
    what: "Cochran's Q test compares a yes/no result measured three or more times on the same patients. It extends McNemar's test.",
    assumes: "The same patients are measured each time and are independent of each other.",
    caution: "It says that the proportion changed at some time, not when.",
    viva: [
      { question: "What is Cochran's Q test used for?", answer: "A yes/no outcome measured three or more times in the same patients." },
      { question: "What would you use with only two time points?", answer: "McNemar's test, which gives the same answer for two." },
      { question: "How do you find which times differ?", answer: "With pairwise McNemar tests, corrected for the number of comparisons." },
    ],
  },
  rm_anova: {
    name: "Repeated-measures ANOVA",
    what: "Repeated-measures ANOVA compares the means of three or more measurements made on the same patients. It separates the change over time from the steady differences between patients.",
    assumes: "The values are roughly normal, and the variances of the differences between every pair of times are similar (sphericity). The Greenhouse-Geisser correction is always applied here, so this need not hold exactly. Every patient must have every measurement.",
    caution: "Patients with one missing visit are left out altogether, which can bias the result if patients dropped out because they were doing badly.",
    viva: [
      { question: "What is sphericity?", answer: "The differences between any two time points have about the same variance. Mauchly's test checks it, and the Greenhouse-Geisser correction allows for it by reducing the degrees of freedom." },
      { question: "Why was the correction used even when Mauchly's test was not significant?", answer: "With few patients Mauchly's test misses real departures, so a clear result does not prove sphericity. When sphericity does hold, the correction changes almost nothing." },
      { question: "Why not repeat paired t tests?", answer: "Each test adds to the chance of a false positive. One overall test keeps it at 5%, and corrected pairwise tests follow." },
      { question: "What happens to patients with a missing visit?", answer: "This method leaves them out. A linear mixed model can use the visits they did attend." },
    ],
  },
  friedman: {
    name: "Friedman test",
    what: "The Friedman test compares three or more measurements made on the same patients using ranks. Each patient's own values are ranked, and the ranks are compared between times.",
    assumes: "The patients are independent and the values can be put in order. It does not need a normal distribution.",
    caution: "It says that some time point differs, not which. The corrected pairwise comparisons show that.",
    viva: [
      { question: "What is the parametric counterpart?", answer: "Repeated-measures ANOVA." },
      { question: "Why rank within each patient?", answer: "It removes the differences between patients, so only the change over time is tested." },
      MULTIPLE,
    ],
  },
  lmm: {
    name: "Linear mixed model",
    what: "A linear mixed model analyses repeated measurements while allowing for the fact that values from the same patient are alike. Each patient gets their own starting level (random intercept). It can compare how groups change over time.",
    assumes: "The residuals and the patient effects are roughly normal, and missing visits do not depend on the values that were missed.",
    caution: "When there are groups, the result that answers the question is the group-by-time interaction: whether the groups changed differently.",
    viva: [
      { question: "Why a mixed model and not repeated-measures ANOVA?", answer: "It keeps patients who missed a visit, and does not need sphericity." },
      { question: "What are fixed and random effects?", answer: "Fixed effects are the ones of interest, such as time and treatment. Random effects allow for differences between patients that are not of interest in themselves." },
      { question: "What does the interaction term test?", answer: "Whether the change over time differs between the groups. In a trial with repeated measurements this is usually the main result." },
      { question: "What is REML?", answer: "Restricted maximum likelihood, the usual way to fit the model. It gives less biased variances than maximum likelihood (ML). The two can give slightly different P values, so the one used must be stated." },
    ],
  },
  pearson: {
    name: "Pearson's correlation",
    what: "Pearson's correlation coefficient (r) measures how closely two measurements follow a straight line. It runs from −1 through 0 to +1.",
    assumes: "Both variables are roughly normal, the relation is a straight line, and there are no extreme outliers.",
    caution: "Correlation is not agreement and not proof of cause. A weak correlation can be highly significant in a large sample; look at r itself.",
    viva: [
      { question: "What does r squared mean?", answer: "The share of the variation in one variable that is explained by a straight-line relation with the other." },
      { question: "Can correlation show that two methods agree?", answer: "No. Two methods can be perfectly correlated while one always reads higher. Bland-Altman analysis is used for agreement." },
      { question: "Does correlation prove causation?", answer: "No. Both may depend on a third factor, or the direction may be the other way round." },
      { question: "When would you use Spearman's instead?", answer: "When either variable is skewed, ordinal or has outliers, or when the relation is steady but not a straight line." },
    ],
  },
  spearman: {
    name: "Spearman's rank correlation",
    what: "Spearman's rho measures how steadily one variable rises or falls as the other rises, using ranks. It runs from −1 through 0 to +1.",
    assumes: "The values can be put in order and the relation goes in one direction. It does not need a normal distribution or a straight line.",
    caution: "A rho near zero rules out a steady rise or fall, not a U-shaped relation. Look at the scatter plot.",
    viva: [
      { question: "Why Spearman's and not Pearson's?", answer: "At least one variable was skewed or ordinal, and ranks are not upset by outliers." },
      { question: "Does a significant P value mean a strong correlation?", answer: "No. The P value depends on the sample size. The strength is the size of rho." },
      { question: "Does correlation prove causation?", answer: "No. Both may depend on a third factor." },
    ],
  },
  kendall: {
    name: "Kendall's rank correlation",
    what: "Kendall's tau compares every pair of patients and counts how often the two variables put them in the same order. It runs from −1 through 0 to +1.",
    assumes: "The values can be put in order.",
    caution: "Tau is usually smaller than Spearman's rho for the same data, so the two must not be compared with each other.",
    viva: [
      { question: "When is Kendall's tau preferred?", answer: "In small samples and when many values are tied." },
      { question: "What is a concordant pair?", answer: "Two patients who are in the same order on both variables." },
      { question: "Does correlation prove causation?", answer: "No. Both may depend on a third factor." },
    ],
  },
  linear: {
    name: "Linear regression",
    what: "Linear regression predicts a measured outcome from one or more factors. Each coefficient (B) is the average change in the outcome for a one-unit rise in that factor. In the multivariable model the other factors are held constant.",
    assumes: "The relation is a straight line, the residuals are roughly normal with even spread, and the patients are independent.",
    caution: "An adjusted coefficient is only as good as the list of factors in the model. Confounders that were not measured are still there.",
    viva: [
      { question: "What does R squared mean?", answer: "The share of the variation in the outcome that the model explains. Adjusted R squared allows for the number of factors." },
      { question: "What is multicollinearity?", answer: "Two factors carry nearly the same information, so the model cannot tell their effects apart and the standard errors grow. The variance inflation factor (VIF) shows it; above 5 to 10 is a concern." },
      { question: "What must be normal in linear regression?", answer: "The residuals, not the outcome or the predictors." },
      { question: "What is the difference between univariable and multivariable analysis?", answer: "Univariable looks at one factor at a time. Multivariable puts them in together, so each effect is adjusted for the others." },
    ],
  },
  logistic: {
    name: "Logistic regression",
    what: "Logistic regression relates one or more factors to a yes/no outcome. The result for each factor is an odds ratio: above 1 the odds of the outcome are higher, below 1 they are lower, and 1 means no association. In the multivariable model each odds ratio is adjusted for the others.",
    assumes: "The patients are independent, continuous factors act steadily on the log-odds, and there are enough events: about 10 for each factor in the model is the usual guide.",
    caution: "An odds ratio is not a risk ratio. When the outcome is common the odds ratio looks further from 1 than the risk ratio does.",
    viva: [
      { question: "Why logistic and not linear regression?", answer: "The outcome is yes or no. Linear regression could predict probabilities below 0 or above 1." },
      { question: "What is the difference between odds ratio and relative risk?", answer: "Odds are events divided by non-events; risk is events divided by all patients. They are close when the outcome is rare (below about 10%)." },
      { question: "How many factors can go in the model?", answer: "A common guide is 10 events for each factor. With fewer, the odds ratios are unstable and too extreme." },
      { question: "What does it mean if the confidence interval includes 1?", answer: "The association is not significant at the 5% level: the data fit both higher and lower odds." },
      { question: "What is confounding?", answer: "A third factor linked to both the exposure and the outcome makes them seem related, or hides a relation. Multivariable analysis adjusts for the confounders that were measured." },
    ],
  },
  firth: {
    name: "Firth's penalised logistic regression",
    what: "This is logistic regression with a small correction (a penalty) that pulls extreme results back towards no effect. Ordinary logistic regression gives odds ratios that are too far from 1 when there are few events, and endless ones when a factor predicts the outcome perfectly. Firth's method gives usable odds ratios in both cases. They are read in the usual way: above 1 the odds of the outcome are higher, below 1 lower.",
    assumes: "The same as ordinary logistic regression, except that it copes with fewer events: the patients are independent and continuous factors act steadily on the log-odds.",
    caution: "It repairs the bias from few events but cannot add information, so the intervals stay wide. A wide interval is an honest answer.",
    viva: [
      { question: "Why Firth's method and not ordinary logistic regression?", answer: "There were few events for the number of factors. Ordinary logistic regression then gives odds ratios that are too extreme. Firth's penalty removes most of that bias." },
      { question: "What is separation?", answer: "A factor, or a mix of factors, predicts the outcome perfectly: for example, every patient with it had the event. The ordinary odds ratio is then infinite. Firth's method still gives a finite one." },
      { question: "Why are the confidence limits not evenly placed around the odds ratio?", answer: "They are profile likelihood limits, which follow the real shape of the likelihood. With few events that shape is lopsided, and the usual (Wald) limits would be misleading." },
      { question: "Does it allow any number of factors?", answer: "No. It lowers the bias, but a model with many factors and few events is still unstable. The factors should be few and chosen in advance." },
    ],
  },
  rate: {
    name: "The event rate",
    what: "An event rate is the number of events divided by the total time that all patients were followed (person-time). Ten patients followed for two years give 20 person-years, and so do 20 patients followed for one year.",
    assumes: "Events come at about the same pace throughout follow-up, and one patient's event does not make another's more likely.",
    caution: "A rate is not a risk. It is for an amount of person-time, so it can be compared with other studies whose follow-up was longer or shorter.",
    viva: [
      { question: "What is the difference between a rate and a risk?", answer: "Risk is the share of patients who had the event in a stated period. A rate divides events by person-time, so it allows for patients who were followed for different lengths of time." },
      { question: "Why use an exact Poisson interval?", answer: "Events are counts and are often few. The exact interval is right even with a handful of events, and gives a sensible upper limit when there are none." },
    ],
  },
  poisson: {
    name: "Poisson regression",
    what: "Poisson regression relates one or more factors to a count. The result for each factor is a rate ratio: above 1 the rate is higher, below 1 it is lower.",
    assumes: "The patients are independent and the variance of the count is about the same as its mean.",
    caution: "Medical counts often vary more than this (overdispersion), which makes the P values too small.",
    viva: [
      { question: "When is Poisson regression used?", answer: "When the outcome is a count, such as the number of seizures or exacerbations." },
      { question: "What is overdispersion?", answer: "The variance of the counts is larger than their mean. Negative binomial regression or robust standard errors are then used." },
      { question: "How do you read a rate ratio of 1.5?", answer: "The rate is 50% higher for a one-unit rise in the factor, or compared with the baseline group." },
    ],
  },
  risk_ratio: {
    name: "Poisson regression with robust standard errors",
    what: "This model relates one or more factors to a yes/no outcome and gives a risk ratio directly, instead of the odds ratio that logistic regression gives. A risk ratio of 1.5 means that the outcome was one and a half times as frequent.",
    assumes: "The patients are independent and there are enough events for the number of factors.",
    caution: "A risk ratio says how many times as frequent the outcome was. Always give the actual percentages too, because doubling a very small risk still leaves a small risk.",
    viva: [
      { question: "Why not logistic regression?", answer: "Logistic regression gives an odds ratio. When the outcome is common, the odds ratio looks further from 1 than the risk ratio, and readers often mistake one for the other." },
      { question: "Why are robust standard errors needed?", answer: "The Poisson model is made for counts and overstates the variance of a yes/no outcome. Robust (sandwich) standard errors correct this, so that the intervals and P values are right." },
      { question: "In which study design can you not report a risk ratio?", answer: "In a case-control study. The investigator fixes the number of patients with the outcome, so the risk cannot be estimated. The odds ratio can." },
    ],
  },
  cox: {
    name: "Cox proportional hazards regression",
    what: "Cox regression relates one or more factors to the time until an event, and makes use of patients who had not had the event when last seen (censored). The result is a hazard ratio: above 1 the event happens at a faster rate, below 1 at a slower rate.",
    assumes: "The hazard ratio stays the same over time (proportional hazards), and patients who were censored had the same outlook as those who stayed.",
    caution: "A hazard ratio of 2 means twice the rate at any moment. It does not mean that patients live half as long.",
    viva: [
      { question: "What is censoring?", answer: "The event had not happened when the patient was last seen, because the study ended or the patient was lost. We know only that they were event-free up to then." },
      { question: "What is the proportional hazards assumption and how was it checked?", answer: "The hazard ratio does not change with time. It is checked with the Schoenfeld residuals; a P value below 0.05 suggests that it does change. Curves that cross are another warning." },
      { question: "Why Cox and not logistic regression?", answer: "Patients were followed for different lengths of time. Cox regression uses how long each was followed; logistic regression ignores it." },
      { question: "How many events are needed?", answer: "About 10 events for each factor. It is the number of events that counts, not the number of patients." },
    ],
  },
  survival: {
    name: "Kaplan-Meier analysis and the log-rank test",
    what: "The Kaplan-Meier method estimates the chance of being free of the event at each time, using every patient for as long as they were followed. The log-rank test compares the whole curves between groups.",
    assumes: "Patients who were censored had the same outlook as those who stayed in the study. The log-rank test works best when the curves do not cross.",
    caution: "The right-hand end of the curve rests on few patients. Check the number at risk before reading anything into it.",
    viva: [
      { question: "What do the small ticks on the curve mean?", answer: "Censored patients: they had not had the event when last seen." },
      { question: "What does it mean if median survival was not reached?", answer: "Fewer than half the patients had the event during follow-up, so the curve never fell to 50%." },
      { question: "What does the log-rank test compare?", answer: "The number of events seen in each group with the number expected if the groups had the same survival, over the whole follow-up. It does not compare survival at one time point." },
      { question: "What does the log-rank test not give?", answer: "The size of the effect. A hazard ratio from Cox regression gives that." },
    ],
  },
  roc: {
    name: "ROC curve analysis",
    what: "A receiver operating characteristic (ROC) curve shows how well a measurement separates patients with and without the outcome, by plotting sensitivity against 1 − specificity at every cut-off. The area under the curve (AUC) sums it up: 0.5 is no better than a coin toss, 1.0 is perfect.",
    assumes: "The true status of each patient is known from a reference standard, and is judged without knowing the marker.",
    caution: "A cut-off chosen from these patients looks better here than it will in new patients. It needs to be tested in another group.",
    viva: [
      { question: "What does an AUC of 0.80 mean?", answer: "If you pick one patient with the outcome and one without, there is an 80% chance that the marker ranks them correctly." },
      { question: "How was the cut-off chosen?", answer: "By the Youden index, the point where sensitivity plus specificity is highest. It treats missed cases and false alarms as equally bad, which may not suit every disease." },
      { question: "What is a good AUC?", answer: "As a rough guide, 0.7 to 0.8 is acceptable, 0.8 to 0.9 is excellent and above 0.9 is outstanding. The confidence interval matters as much." },
      { question: "How do you compare two AUCs from the same patients?", answer: "With DeLong's test, which allows for the two curves coming from the same patients." },
    ],
  },
  diagnostic: {
    name: "Diagnostic accuracy",
    what: "Diagnostic accuracy compares a test with a reference standard. Sensitivity is the share of diseased patients the test picks up; specificity is the share of healthy patients it clears. Predictive values say how far to trust a positive or a negative result.",
    assumes: "The reference standard is right, every patient had both tests, and each was read without knowing the other.",
    caution: "Predictive values depend on how common the disease is. Those from a hospital sample do not apply to a screening camp.",
    viva: [
      { question: "What is the difference between sensitivity and positive predictive value?", answer: "Sensitivity starts from patients who have the disease: how many test positive. Positive predictive value starts from positive tests: how many have the disease." },
      { question: "What happens to the predictive values when the disease is rare?", answer: "The positive predictive value falls and the negative predictive value rises. Sensitivity and specificity stay about the same." },
      { question: "What is a likelihood ratio?", answer: "How much a result changes the odds of disease. A positive ratio above 10 or a negative ratio below 0.1 changes them a lot." },
      { question: "Which matters more for screening?", answer: "High sensitivity, so that few cases are missed. A specific test is then used to confirm." },
    ],
  },
  kappa: {
    name: "Cohen's kappa",
    what: "Cohen's kappa measures how far two observers agree on categories beyond the agreement expected by chance. It is 1 for perfect agreement and 0 for no more than chance. The weighted form gives part credit for near misses on an ordered scale.",
    assumes: "The same patients were rated by both observers, independently, using the same categories.",
    caution: "Kappa can be low even when the observers agree on most patients, if one category is very common. Report the percentage agreement beside it.",
    viva: [
      { question: "Why not just report percentage agreement?", answer: "Some agreement happens by chance. Kappa removes it." },
      { question: "How is kappa interpreted?", answer: "By the Landis and Koch guide: 0.21 to 0.40 fair, 0.41 to 0.60 moderate, 0.61 to 0.80 substantial, above 0.80 almost perfect." },
      { question: "When is weighted kappa used?", answer: "For ordered categories, so that a disagreement of one grade counts less than one of three grades." },
    ],
  },
  icc: {
    name: "Intraclass correlation coefficient",
    what: "The intraclass correlation coefficient (ICC) measures how closely repeated measurements of the same patients agree. It is the share of the total variation that is due to real differences between patients.",
    assumes: "The measurements are roughly normal, and the patients cover the range seen in practice.",
    caution: "There are several forms of ICC that give different values, so the form used must be stated.",
    viva: [
      { question: "Why ICC and not Pearson's correlation?", answer: "Pearson's r ignores a constant difference between observers. The ICC for absolute agreement falls when one observer always reads higher." },
      { question: "How is the ICC interpreted?", answer: "Below 0.5 poor, 0.5 to 0.75 moderate, 0.75 to 0.9 good, above 0.9 excellent, judged by its confidence interval and not only the estimate." },
      { question: "Which form was used?", answer: "Two-way, absolute agreement, single measurement: each patient was measured by each of the observers, and the result is for one reading, as in practice." },
    ],
  },
  bland_altman: {
    name: "Bland-Altman analysis",
    what: "Bland-Altman analysis checks whether two ways of measuring the same thing can replace each other. It gives the average difference (bias) and the limits of agreement, between which about 95% of the differences lie.",
    assumes: "The differences are roughly normal and do not grow with the size of the measurement.",
    caution: "Statistics cannot say whether the limits are narrow enough. That is a clinical decision, best made before looking at the data.",
    viva: [
      { question: "Why not use correlation to compare two methods?", answer: "Correlation shows whether they rise together, not whether they give the same number. A method that always reads 10 units higher correlates perfectly." },
      { question: "How are the limits of agreement worked out?", answer: "Mean difference plus and minus 1.96 times the SD of the differences." },
      { question: "What do you look for on the plot?", answer: "Points scattered evenly around the bias. A funnel shape or slope means that the disagreement depends on the size of the measurement." },
    ],
  },
  cronbach: {
    name: "Cronbach's alpha",
    what: "Cronbach's alpha measures how well the items of a questionnaire hang together as one scale. It usually lies between 0 and 1.",
    assumes: "The items measure one thing and are scored in the same direction.",
    caution: "A high alpha does not prove that the questionnaire measures what it should (validity). Alpha also rises simply because there are more items.",
    viva: [
      { question: "What is an acceptable alpha?", answer: "Usually 0.7 or more. Above about 0.95 suggests that some items repeat each other." },
      { question: "What is the difference between reliability and validity?", answer: "Reliability is getting the same answer each time. Validity is measuring the right thing. A scale can be reliable and still not valid." },
      { question: "What does \"alpha if item deleted\" show?", answer: "How alpha would change without that item. A clear rise suggests that the item does not belong or is scored the wrong way round." },
    ],
  },
} satisfies Record<string, Lesson>;

/** Said when the plan chose the factors of a model by their P value. */
export const SCREENING: Pick<Lesson, "caution" | "viva"> = {
  caution: "The factors in this model were chosen by their univariable P value. This is common but weak practice. It can leave out a real confounder that looks unimportant alone, and because the same data chose the factors and tested them, the remaining P values look smaller than they should.",
  viva: [{ question: "Is it right to choose factors by their univariable P value?", answer: "It is common, but not recommended. A factor can matter only after adjustment, and testing what the data themselves picked makes the results look too good. It is better to choose factors in advance from what is known about the disease, and to say so." }],
};
/** Said when variables were removed from a model step by step. */
export const BACKWARD: Pick<Lesson, "caution" | "viva"> = {
  caution: "Backward selection starts with every factor and removes the least useful one at a time. The model that is left looks more certain than it is, because the same patients chose the factors and tested them: its P values are too small and its confidence intervals too narrow. Read the full model beside it, and trust a finding more when both models show it.",
  viva: [{ question: "What is wrong with backward selection?", answer: "The factors that stay are the ones that happened to look strong in these patients, so their effects are overstated and their P values are too small. A slightly different sample could leave a different model. That is why the full model is shown beside it. Factors known to matter, such as age, should be kept whatever their P value." }],
};
/** Said when groups with an order were also tested for a trend. */
export const TREND: Pick<Lesson, "caution" | "viva"> = {
  caution: "The groups have an order, so two questions were asked. The overall test asks whether any group differs from the others and ignores the order. The test for trend asks whether the values rise or fall along the order. It can find a steady rise that the overall test misses, and it can miss a difference that goes up and then down again. Report both, whatever they show.",
  viva: [{ question: "Why can the overall test and the test for trend disagree?", answer: "They ask different questions. The overall test spreads its power over every possible kind of difference. The test for trend spends all of it on one: a steady rise or fall. So a small steady rise can give a significant trend and no significant overall difference, and a peak in the middle group can do the opposite. Choosing the smaller of the two P values afterwards would be wrong." }],
};
/** Said when groups were cut at a value taken from the sample. */
export const SAMPLE_CUT: Pick<Lesson, "caution" | "viva"> = {
  caution: "The groups were made at a cut-off taken from these patients. Another sample would have another cut-off, so do not use it as a clinical threshold.",
  viva: [{ question: "Why divide a measurement at the median?", answer: "It gives groups of similar size and is easy to show in a table. But it throws information away, treats patients just above and just below the cut-off as different, and the cut-off belongs to this sample only. Where possible, the measurement should also be analysed as it is." }],
};
/** Said when a fitted model is tested as a marker. */
export const BORDERLINE: Pick<Lesson, "viva"> = {
  viva: [{ question: "Another test gives a different answer. Why not report that one?", answer: "Because the test was fixed by a rule before the result was seen. Choosing the test that gives the P value you want makes false positives far more common. I report the test the rule chose, show the others, and call the finding borderline." }],
};
export const APPARENT: Pick<Lesson, "caution" | "viva"> = {
  caution: "The AUC of a model here is its apparent performance: it was tested on the patients it was built from, which flatters it. Expect a lower AUC in new patients.",
  viva: [{ question: "Was the model validated?", answer: "No. The AUC shown is apparent performance, on the same patients that built the model. To know how it does in new patients it needs cross-validation or bootstrapping, or better, a separate group of patients." }],
};

export type LessonId = keyof typeof LESSONS;

/** Engine method names → lesson. */
const ALIASES: Record<string, LessonId> = {
  student_t: "students_t", exact_binomial: "one_sample_proportion", z_proportion: "one_sample_proportion",
  chi_square_yates: "chi_square", mcnemar_exact: "mcnemar", weighted_kappa: "kappa", fleiss_kappa: "kappa",
  kaplan_meier: "survival", log_rank: "survival", logrank: "survival", km: "survival",
  delong_compare: "roc", kruskal_wallis: "kruskal", mixed_model: "lmm", linear_mixed_model: "lmm",
  linear_regression: "linear", logistic_regression: "logistic", firth_logistic: "firth", incidence_rate: "rate",
  poisson_regression: "poisson", robust_poisson: "risk_ratio", negative_binomial: "poisson",
  diagnostic_accuracy: "diagnostic", mcnemar_diagnostic: "diagnostic",
};
export function lessonFor(method: string): Lesson | null {
  const id = Object.prototype.hasOwnProperty.call(ALIASES, method) ? ALIASES[method] : method;
  return Object.prototype.hasOwnProperty.call(LESSONS, id) ? (LESSONS[id as LessonId] as Lesson) : null;
}
