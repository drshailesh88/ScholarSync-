# How a test is chosen

For a statistician to review. These rules apply only when neither the resident nor the Methods chapter names a test. The code is in `choose.ts`, `groups.ts`, `trend.ts`, `measures.ts`, `norms.ts`, `cuts.ts` and `models.ts`; a test keeps the thresholds below equal to the code.

A named test always wins, with four exceptions, each stated under the table: a test for measurements named for categories (or the reverse), a two-group test named for three or more groups, a test of means when a group has one patient, and chi-square when expected counts are too small.

The choice looks at the shape of the data, never at the P value of the comparison.

## Measurements in separate groups

1. **Normal in every group?** Each group is checked alone.
   - Up to 50 values: Shapiro-Wilk P of 0.05 or more.
   - More than 50 values: the same, or skewness within ±1 and excess kurtosis within ±3.
   - Fewer than 3 values: not taken as normal.
2. **Not normal, or a score:** Mann-Whitney U test (two groups) or Kruskal-Wallis test (three or more).
3. **Normal:** a test of means. Equal variances are *not* assumed when any of these holds:
   - Levene's test, centred on the median, gives P below 0.05;
   - the largest SD is more than 2 times the smallest;
   - the largest group is more than 4 times the smallest, and the smallest has fewer than 10 patients.

   Then Welch's t test or Welch's ANOVA. Otherwise Student's t test or one-way ANOVA.
4. **Groups of one patient** stay in rank tests, chi-square and Fisher's test. If the plan names a test of means, they are left out of the test, kept in the table, and the footnote says so. A group with no recorded value is always left out.

A **score** is an ordered scale of more than 6 numbers, such as pain from 0 to 10.

## Categories in separate groups

- 2 × 2 table: Fisher's exact test if any expected count is below 5, otherwise Pearson's chi-square without correction.
- Larger table: Fisher's exact test if more than 20% of expected counts are below 5, or any is below 1; otherwise chi-square.
- **Codes 0, 1, 2 without names** (three or more): taken as an order and compared by ranks, with a warning that asks what they stand for.
- **Named ordered categories** (mild, moderate, severe): compared as proportions, by chi-square or Fisher. A rank test is used when it is named.

## Trend across ordered groups

Only when the plan says that the groups have an order (periods, stages, doses, grades). The order is that of the group's category list. Every variable then gets a test for trend beside the overall test. Both are always printed, in the same table row and the same sentence, whatever their P values. The direction is always stated.

| Overall test used | Test for trend |
|---|---|
| ANOVA | linear contrast between the means, pooled variance |
| Welch's ANOVA | linear contrast, each group keeping its own variance (Satterthwaite df) |
| Kruskal-Wallis | Jonckheere-Terpstra |
| Chi-square or Fisher, variable with two categories | Cochran-Armitage |
| Chi-square or Fisher, variable with ordered categories | linear-by-linear association, (N − 1)r² |
| Chi-square or Fisher, variable whose categories have no order | none, and the footnote says so |

- **The kind of trend test follows the kind of overall test, never its result.** There is no choice between the two.
- **Scores:** groups are equally spaced (1, 2, 3, ...). A group with no patients or left out of the test keeps its place, so the step across it counts as two. Jonckheere-Terpstra uses the order only.
- **Exact P values:** Cochran-Armitage is exact when the overall test is Fisher or an expected count is too small; the two-sided P adds up every result at least as far from the expected trend. Jonckheere-Terpstra is exact without ties in up to 100 patients (twice the smaller tail). Otherwise both use the normal approximation, corrected for ties, without continuity correction.
- **Unordered groups are refused.** The column must be marked as ordered categories. A column marked as names is accepted only when the plan calls it ordered and the numbers in its labels rise or fall all the way (2001-2005, 2006-2010). "Ward 1, Ward 2, Ward 3" passes that check, so the plan must not call such groups ordered.
- **At least three groups** with patients are needed. If the overall test was refused, there is no trend test.
- If the numbers in the labels of ordered groups do not run in order, or the groups were cut from the variable itself, a warning says so.

## After a significant overall test

| Overall test | Pairs of groups |
|---|---|
| ANOVA | Tukey |
| Welch's ANOVA | Games-Howell |
| Kruskal-Wallis | Dunn, Bonferroni correction |
| Chi-square or Fisher | the same test on each pair, Holm correction |
| Friedman, repeated-measures ANOVA, Cochran's Q | signed-rank, paired t or exact McNemar, Holm correction |

## Repeated measurements in the same patients

- Two occasions: paired t test if the changes are normal (same check as above), otherwise Wilcoxon signed-rank.
- Three or more: repeated-measures ANOVA if the residuals are normal, otherwise Friedman. A linear mixed model replaces the ANOVA when more than 10% of at least 10 patients missed a measurement.
- The Greenhouse-Geisser correction is always applied, whatever Mauchly's test shows, because that test misses unequal spread in small samples.
- Yes or no, twice: McNemar's test, exact when fewer than 25 patients changed. Yes or no, three or more times: Cochran's Q.
- Columns with two categories whose names differ are matched by code when they hold the same two codes. They are refused when the names show that a code means the opposite in the other column (1 = Yes here, 1 = No there). The footnote says how they were matched. When nothing in the names shows that they mean the same, a warning asks for a check.

## Correlation

- Two measurements, both normal (same check as above): Pearson. Otherwise Spearman. The plan can name Kendall.
- A column with two categories is accepted when one of them is clearly the higher: yes or present against no or absent, a word against its negation, low against high, bare numbers, or a condition that the plan coded 1 when true and 0 when not. That category always counts as the higher one, whatever its code, and the text and the table say which it is.
- Two names without an order (male and female) and unordered categories with three or more values are refused.

## Cronbach's alpha

Items may be read partly as numbers and partly as categories when all are whole numbers on one scale. An item in words, in fractions, with a yes or no among longer scales, or with numbers more than one step outside the range of the others is refused, and the reason names the item.

## When a new column cannot be made

- One of several variables, predictors, markers or tests: it alone is left out, and the text and the footnote of the first table say so. A model goes on without that predictor and says that it is not adjusted for it. A combined ROC model that needed it is left out whole.
- The group, the outcome, the time, an occasion, an item of a scale, the reference or a part of the filter: the whole analysis is refused. The same applies when only the always-kept (adjusting) predictors of a model would be left.
- If any analysis gave no result, the chapter opens with how many, which and why.

## Exact and approximate P values

Mann-Whitney and signed-rank P values are exact in groups under 50 without ties (for signed-rank, also without unchanged patients). Otherwise they use the normal approximation, corrected for ties and continuity. The label under each table says which.

## When the answer depends on the test

The usual alternatives are also calculated: Student or ANOVA, Welch and the rank test for measurements; chi-square and Fisher for categories; paired t and signed-rank for two occasions. A test of means is not offered as an alternative when a group has fewer than 3 values. If one of them falls on the other side of 0.05, the chosen test is kept. The other P values are given in a footnote, a warning on screen and the teaching note. The test is never changed because of its result.

## Direction

Every difference is the second group minus the first, or the later occasion minus the earlier. Every odds, risk or hazard ratio is the second group against the first, or a category against its stated reference.

## Models too large for the data

What counts is the number of events (Cox, Poisson), of the rarer outcome (logistic, risk ratio) or of patients (linear). A factor with several categories counts once for each category after the first.

- Fewer than 5 for each factor (linear: 3; Firth: 2): the model is refused. From there to 10: shown, with a warning.
- The text, the footnote and the warning say what was refused, how many events there were, and how many factors they can carry: events ÷ 10 by the usual rule, events ÷ 5 at the very most. They advise fewer factors, chosen on medical grounds. The program never says which.
- The table prints "Not fitted" for such a model. "Not estimable" is kept for models that failed for another reason.
- The results for each factor alone stay. If the plan did not ask for them, they are added when the full model is refused as too large, so that something is shown; the text says they are not adjusted.
- If the outcome is also perfectly predicted, both reasons are given.
- If no more than one factor can be carried, the text says that no adjusted model is possible.

## Backward selection

Only when the plan asks for it, for logistic and Cox regression. The full model is always reported beside the selected one.

- **Patients:** fixed at the start as those with every variable of the full model recorded. Every step uses them, so both models have the same number of patients. It is printed for each.
- **By P value:** each variable is tested with the likelihood ratio test (or the Wald test, if named). The one with the largest P is removed while that P is above the limit in the plan. The program has no default limit.
- **By AIC:** the variable whose removal lowers the AIC most is removed, until no removal lowers it. This is R's `step()`.
- A variable with several categories is kept or removed as a whole. Variables that the plan always keeps are never removed.
- A variable that only repeats the others is removed first; of several, the last listed. Equal P values or AICs: the first listed goes.
- If the plan also screens by univariable P value, screening comes first and its result is the full model.
- If the full model cannot be fitted (for example a category with no events), nothing is selected and the reason is given. Firth's method and other families keep the full model, with a warning.
- **Wording:** the findings are told from the full model. The estimates of the selected model are listed but never called significant or set in bold. The text, the table, the figure and the Methods say that such a model looks more certain than it is.

If every variable is removed, only the full model is shown.

## Groups made from the sample itself

At the median, tertiles, quartiles, or a stated number of SDs from the mean, also of a before-after change.

- Medians, tertiles and quartiles are interpolated as R does by default (type 7). SPSS interpolates differently, so its tertiles and quartiles can differ slightly in a small sample.
- **A value equal to the cut-off goes to the lower group**, unless the plan says upper. The table footnote states the cut-off and the side.
- The cut-off comes from every patient with a value, even when an analysis is limited to some of them. The plan can name others, such as controls only; the footnote then says so.
- Values that differ only by the computer's rounding (one part in a thousand million) count as equal.
- Refused, with the reason: everyone has the same value, everyone falls on one side, two cut-offs coincide, or a median, tertile or quartile group is empty because many patients share a value.
- Comparing the groups on the measurement that made them gives a warning: they must differ in it.

## Comparison with a published value

The published value comes from the resident and is taken as exact. A missing source gives a warning.

- **Measurement, normal, or more than 50 patients:** one-sample t test.
- **Measurement, not normal, or a score, up to 50 patients:** one-sample Wilcoxon signed-rank test. It takes the published value as a median, and a warning says so. Patients with exactly the published value are left out of the ranking.
- **Category:** exact binomial test with the Clopper-Pearson interval. If named, the z test without continuity correction, with the Wilson interval.
- **Which category:** the plan must name it. It is worked out only when the two categories read yes and no, present and absent, positive and negative, true and false, or done and not done. Anything else, such as codes 1 and 2 or male and female, is refused. The table and the text always name the category.
- A proportion must be between 0 and 1. A percentage such as 35 is refused, not converted.

Every difference is these patients minus the published value.

## Mean and median together

With the summary "both", a measurement takes two labelled lines, mean ± SD and median (IQR). The test is chosen by the rules above, exactly as without it, and the footnote names it.

## Survival

Kaplan-Meier estimates, with log-log confidence intervals for the median and for survival percentages; log-rank test; Cox regression with Efron's method for ties.

## Thresholds

| Name in the code | Value | Meaning |
|---|---|---|
| NORMAL_P | 0.05 | Shapiro-Wilk P below this: not normal |
| LEAST_FOR_MEANS | 3 | a group with fewer values cannot be checked for normality, and no test of means is offered as an alternative |
| LARGE_GROUP | 50 | above this many values, skewness and kurtosis may also show normality |
| MAX_SKEWNESS | 1 | largest skewness accepted, either sign |
| MAX_KURTOSIS | 3 | largest excess kurtosis accepted, either sign |
| LEVENE_P | 0.05 | Levene P below this: unequal variances |
| SD_RATIO | 2 | largest SD over smallest SD, above this: unequal variances |
| SIZE_RATIO | 4 | largest group over smallest group, above this: very unequal sizes |
| SMALL_GROUP | 10 | very unequal sizes matter when the smallest group is below this |
| EXPECTED_SMALL | 5 | an expected count below this is small |
| EXPECTED_SHARE | 0.2 | share of small expected counts allowed in a larger table |
| EXPECTED_LEAST | 1 | no expected count in a larger table may be below this |
| MCNEMAR_EXACT | 25 | fewer changed patients than this: exact McNemar test |
| MIXED_MISSING | 0.1 | more than this share of patients with a gap: mixed model |
| MIXED_PATIENTS | 10 | fewest patients for that switch |
| SIGNIFICANT | 0.05 | P below this is called significant |
