/** R functions the script may need. Only those it calls are printed, with whatever they call in turn. */
import { MEASURE_HELPERS } from "./measureHelpers";

interface Helper { code: string }

const RAW: Record<string, string> = {
  report: String.raw`# Prints one labelled result. Every number in the chapter has a line like this.
report <- function(id, value, what) {
  value <- suppressWarnings(as.numeric(value))[1]
  cat(sprintf("%-46s %-16s %s\n", id, format(value, digits = DIGITS), what))
}`,

  report_summary: String.raw`# n, mean, SD, median and quartiles in each group and in everyone
report_summary <- function(id, x, group) {
  one <- function(v, at) {
    v <- v[!is.na(v)]
    if (length(v) == 0) return(invisible())
    name <- paste0(id, ".", at)
    report(paste0(name, ".n"), length(v), "Number of patients")
    report(paste0(name, ".mean"), mean(v), "Mean")
    if (length(v) > 1) report(paste0(name, ".sd"), sd(v), "Standard deviation")
    report(paste0(name, ".median"), median(v), "Median")
    report(paste0(name, ".q1"), quantile(v, 0.25), "25th percentile")
    report(paste0(name, ".q3"), quantile(v, 0.75), "75th percentile")
    report(paste0(name, ".min"), min(v), "Lowest value")
    report(paste0(name, ".max"), max(v), "Highest value")
  }
  if (nlevels(group) > 1) for (i in seq_len(nlevels(group))) one(x[group == levels(group)[i]], paste0("g", i))
  one(x, "g_all")
}`,

  report_norm: String.raw`# One group against a published mean: one-sample t test
report_norm <- function(id, x, norm) {
  x <- x[!is.na(x)]; n <- length(x)
  test <- t.test(x, mu = norm)
  report_test(id, test, n)
  report(paste0(id, ".e1"), mean(x) - norm, "Mean minus the published value")
  report(paste0(id, ".e1.se"), test$stderr, "Standard error")
  report(paste0(id, ".e1.low"), test$conf.int[1] - norm, "Lower 95% limit")
  report(paste0(id, ".e1.high"), test$conf.int[2] - norm, "Upper 95% limit")
  report(paste0(id, ".e2"), mean(x), "Mean")
  report(paste0(id, ".e2.se"), test$stderr, "Standard error")
  report(paste0(id, ".e2.low"), test$conf.int[1], "Lower 95% limit")
  report(paste0(id, ".e2.high"), test$conf.int[2], "Upper 95% limit")
  limits <- noncentral(as.numeric(test$statistic), n - 1) / sqrt(n)
  report(paste0(id, ".e3"), (mean(x) - norm) / sd(x), "Cohen's d")
  report(paste0(id, ".e3.low"), limits[1], "Lower 95% limit")
  report(paste0(id, ".e3.high"), limits[2], "Upper 95% limit")
}`,

  report_norm_share: String.raw`# One group against a published proportion. yes: TRUE for patients in the category
report_norm_share <- function(id, yes, norm, exact) {
  yes <- yes[!is.na(yes)]; k <- sum(yes); n <- length(yes)
  test <- if (exact) binom.test(k, n, norm) else suppressWarnings(prop.test(k, n, norm, correct = FALSE))
  report(paste0(id, ".n"), n, "Patients with a recorded value")
  if (!exact) report(paste0(id, ".statistic"), (k / n - norm) / sqrt(norm * (1 - norm) / n), "z")
  report(paste0(id, ".p"), test$p.value, "P value")
  report(paste0(id, ".e1"), k / n - norm, "Proportion minus the published value")
  report(paste0(id, ".e1.low"), test$conf.int[1] - norm, "Lower 95% limit")
  report(paste0(id, ".e1.high"), test$conf.int[2] - norm, "Upper 95% limit")
  report(paste0(id, ".e2"), k / n, "Proportion")
  report(paste0(id, ".e2.low"), test$conf.int[1], "Lower 95% limit")
  report(paste0(id, ".e2.high"), test$conf.int[2], "Upper 95% limit")
}`,

  report_backward: String.raw`# Backward selection. Removes one variable at a time from the full model and refits on the same patients.
# limit: the P value above which a variable is removed; NULL removes by the AIC, as step() does
report_backward <- function(id, fit, keep = character(0), limit = NULL, wald = FALSE) {
  everything <- attr(terms(fit), "term.labels"); left <- everything
  refit <- function(v) update(fit, reformulate(c("1", v), "."))
  size <- function(m) sum(!is.na(coef(m)))
  loglik <- function(m) as.numeric(logLik(m))
  aic <- function(m) 2 * size(m) - 2 * loglik(m)
  wald_chi <- function(v) {                     # all categories of one variable together
    others <- refit(setdiff(left, v)); m <- refit(c(setdiff(left, v), v))
    b <- coef(m); b <- b[!is.na(b)]
    new <- setdiff(names(b), names(coef(others)))
    if (length(new)) sum(b[new] * solve(vcov(m)[new, new, drop = FALSE], b[new])) else 0
  }
  report(paste0(id, ".aic"), aic(fit), "AIC of the full model")
  now <- fit; step <- 0
  repeat {
    can_go <- setdiff(left, keep)
    if (length(can_go) == 0) break
    without <- lapply(can_go, function(v) refit(setdiff(left, v)))
    df <- size(now) - sapply(without, size)
    chi <- if (wald) sapply(can_go, wald_chi) else pmax(0, 2 * (loglik(now) - sapply(without, loglik)))
    p <- pchisq(chi, df, lower.tail = FALSE); a <- sapply(without, aic)
    if (any(df == 0)) out <- max(which(df == 0))      # it repeats what the others say
    else if (is.null(limit)) { out <- which(a <= min(a) + 1e-9)[1]; if (a[out] >= aic(now) - 1e-9) break }
    else { out <- which(p >= max(p) - 1e-9)[1]; if (p[out] <= limit) break }
    step <- step + 1; at <- paste0(id, ".step", step); name <- can_go[out]
    report(paste0(at, ".variable"), match(name, everything), paste("Removed:", name))
    report(paste0(at, ".df"), df[out], "Degrees of freedom")
    if (df[out] > 0) {
      report(paste0(at, ".statistic"), chi[out], if (wald) "Wald chi-square" else "Likelihood ratio chi-square")
      report(paste0(at, ".p"), p[out], "P value")
    }
    report(paste0(at, ".aic"), a[out], "AIC without it")
    left <- setdiff(left, name); now <- without[[out]]
  }
  report(paste0(id, ".left"), length(left), "Variables left in the model")
}`,

  report_counts: String.raw`# Number and percentage of each category, in each group and in everyone
report_counts <- function(id, x, group) {
  one <- function(v, at) {
    v <- v[!is.na(v)]
    report(paste0(id, ".", at, ".n"), length(v), "Patients with a recorded value")
    n <- table(v)
    for (k in seq_along(n)) {
      report(paste0(id, ".", at, ".count", k), n[k], paste("Number:", names(n)[k]))
      if (length(v) > 0) report(paste0(id, ".", at, ".percent", k), 100 * n[k] / length(v), "Percentage")
    }
  }
  if (nlevels(group) > 1) for (i in seq_len(nlevels(group))) one(x[group == levels(group)[i]], paste0("g", i))
  one(x, "g_all")
}`,

  report_test: String.raw`# The n, test statistic, degrees of freedom and P value of a standard R test
report_test <- function(id, test, n) {
  report(paste0(id, ".n"), n, "Patients in the test")
  report(paste0(id, ".statistic"), test$statistic, paste("Test statistic", names(test$statistic)[1]))
  if (!is.null(test$parameter)) report(paste0(id, ".df"), test$parameter[1], "Degrees of freedom")
  if (length(test$parameter) > 1) report(paste0(id, ".df2"), test$parameter[2], "Second degrees of freedom")
  report(paste0(id, ".p"), test$p.value, "P value")
}`,

  noncentral: String.raw`# 95% limits for a standardised effect, from the noncentral t distribution
noncentral <- function(t, df) {
  limit <- function(p) uniroot(function(ncp) suppressWarnings(pt(t, df, ncp)) - p, t + c(-3, 3),
                               extendInt = "yes", tol = 1e-12)$root
  c(limit(0.975), limit(0.025))
}`,

  report_t: String.raw`# Two-sample t test: difference in means, Cohen's d and Hedges' g
report_t <- function(id, a, b, equal) {   # a: the second group, b: the first
  a <- a[!is.na(a)]; b <- b[!is.na(b)]
  test <- t.test(a, b, var.equal = equal)
  report_test(id, test, length(a) + length(b))
  report(paste0(id, ".e1"), mean(a) - mean(b), "Difference in means (second group minus first)")
  report(paste0(id, ".e1.se"), test$stderr, "Standard error")
  report(paste0(id, ".e1.low"), test$conf.int[1], "Lower 95% limit")
  report(paste0(id, ".e1.high"), test$conf.int[2], "Upper 95% limit")
  df <- length(a) + length(b) - 2
  pooled <- sqrt(((length(a) - 1) * var(a) + (length(b) - 1) * var(b)) / df)
  scale <- sqrt(1 / length(a) + 1 / length(b))
  d <- (mean(a) - mean(b)) / pooled
  limits <- noncentral(d / scale, df) * scale
  small <- exp(lgamma(df / 2) - lgamma((df - 1) / 2) - 0.5 * log(df / 2))   # Hedges' correction
  for (k in 1:2) {
    f <- c(1, small)[k]
    name <- paste0(id, ".e", k + 1)
    report(name, d * f, c("Cohen's d", "Hedges' g")[k])
    report(paste0(name, ".low"), limits[1] * f, "Lower 95% limit")
    report(paste0(name, ".high"), limits[2] * f, "Upper 95% limit")
  }
}`,

  report_rank: String.raw`# Mann-Whitney U test with the median of all differences between the groups
report_rank <- function(id, a, b, exact) {   # a: the second group, b: the first
  a <- a[!is.na(a)]; b <- b[!is.na(b)]
  test <- suppressWarnings(wilcox.test(a, b, exact = exact, conf.int = TRUE, tol.root = 1e-10))
  n1 <- length(a); n2 <- length(b); N <- n1 + n2
  report(paste0(id, ".n"), N, "Patients in the test")
  report(paste0(id, ".statistic"), test$statistic, "U for the second group (R calls it W)")
  report(paste0(id, ".p"), test$p.value, "P value")
  report(paste0(id, ".e1"), median(outer(a, b, "-")), "Median of differences, second group minus first (Hodges-Lehmann)")
  report(paste0(id, ".e1.low"), test$conf.int[1], "Lower 95% limit")
  report(paste0(id, ".e1.high"), test$conf.int[2], "Upper 95% limit")
  share <- as.numeric(test$statistic) / (n1 * n2)
  rb <- 2 * share - 1
  half <- qnorm(0.975) * sqrt((N + 1) / (3 * n1 * n2))
  report(paste0(id, ".e2"), rb, "Rank-biserial correlation")
  if (abs(rb) < 1) {   # no interval when the groups do not overlap at all
    report(paste0(id, ".e2.low"), tanh(atanh(rb) - half), "Lower 95% limit")
    report(paste0(id, ".e2.high"), tanh(atanh(rb) + half), "Upper 95% limit")
  }
  ties <- table(c(a, b))
  sigma <- sqrt(n1 * n2 / 12 * (N + 1 - sum(ties^3 - ties) / (N * (N - 1))))
  report(paste0(id, ".e3"), abs(as.numeric(test$statistic) - n1 * n2 / 2) / sigma / sqrt(N), "Effect size r")
  report(paste0(id, ".e4"), share, "Chance that a value from group 2 exceeds one from group 1")
}`,

  report_anova: String.raw`# One-way ANOVA (equal = TRUE) or Welch's ANOVA (equal = FALSE)
report_anova <- function(id, x, group, equal) {
  keep <- !is.na(x); x <- x[keep]; group <- droplevels(group[keep])
  report_test(id, oneway.test(x ~ group, var.equal = equal), length(x))
  ss <- summary(aov(x ~ group))[[1]]
  between <- ss[1, "Sum Sq"]; within <- ss[2, "Sum Sq"]
  report(paste0(id, ".e1"), between / (between + within), "Eta squared")
  if (equal) {
    ms <- ss[2, "Mean Sq"]
    report(paste0(id, ".e2"), max(0, (between - ss[1, "Df"] * ms) / (between + within + ms)), "Omega squared")
  }
}`,

  report_kruskal: String.raw`# Kruskal-Wallis test
report_kruskal <- function(id, x, group) {
  keep <- !is.na(x); x <- x[keep]; group <- droplevels(group[keep])
  test <- kruskal.test(x, group)
  report_test(id, test, length(x))
  H <- as.numeric(test$statistic); N <- length(x); k <- nlevels(group)
  report(paste0(id, ".e1"), H / (N - 1), "Epsilon squared")
  report(paste0(id, ".e2"), max(0, (H - k + 1) / (N - k)), "Eta squared (H)")
}`,

  other_test: String.raw`# P value of another usual test for the same groups
other_test <- function(id, x, group, method, exact = FALSE) {
  keep <- !is.na(x); x <- x[keep]; group <- droplevels(group[keep])
  p <- switch(method,
    student_t    = t.test(x ~ group, var.equal = TRUE)$p.value,
    welch_t      = t.test(x ~ group)$p.value,
    mann_whitney = suppressWarnings(wilcox.test(x ~ group, exact = exact)$p.value),
    anova        = oneway.test(x ~ group, var.equal = TRUE)$p.value,
    welch_anova  = oneway.test(x ~ group)$p.value,
    kruskal      = kruskal.test(x, group)$p.value)
  report(paste0(id, ".alt.", method, ".p"), p, "P value of another test")
}`,

  report_pairs: String.raw`# Every pair of groups after an overall test
report_pairs <- function(id, x, group, method, adjust = "bonferroni") {
  keep <- !is.na(x); x <- x[keep]; group <- droplevels(group[keep])
  k <- nlevels(group); N <- length(x)
  n <- tapply(x, group, length); m <- tapply(x, group, mean); v <- tapply(x, group, var)
  mse <- sum((n - 1) * v) / (N - k)
  pairs <- combn(k, 2)
  i <- pairs[2, ]; j <- pairs[1, ]              # later group minus earlier
  if (method == "dunn") {                       # compares mean ranks
    r <- rank(x); m <- tapply(r, group, mean); ties <- table(x)
    difference <- m[i] - m[j]
    se <- sqrt((N * (N + 1) / 12 - sum(ties^3 - ties) / (12 * (N - 1))) * (1 / n[i] + 1 / n[j]))
    p <- p.adjust(2 * pnorm(-abs(difference / se)), adjust)
    half <- NA
  } else {
    difference <- m[i] - m[j]
    if (method == "games_howell") {             # each pair uses its own spread
      a <- v[i] / n[i]; b <- v[j] / n[j]
      se <- sqrt(a + b); df <- (a + b)^2 / (a^2 / (n[i] - 1) + b^2 / (n[j] - 1))
    } else {
      se <- sqrt(mse * (1 / n[i] + 1 / n[j])); df <- rep(N - k, length(i))
    }
    t <- abs(difference / se)
    if (method %in% c("tukey", "games_howell")) {
      p <- ptukey(t * sqrt(2), k, df, lower.tail = FALSE)
      half <- qtukey(0.95, k, df) / sqrt(2) * se
    } else {
      p <- p.adjust(2 * pt(-t, df), method)
      half <- qt(1 - 0.025 / (if (method == "bonferroni") length(i) else 1), df) * se
    }
  }
  report(paste0(id, ".n"), N, "Patients")
  for (h in seq_along(i)) {
    at <- paste0(id, ".e", h)
    report(at, difference[h], paste("Difference:", levels(group)[i[h]], "minus", levels(group)[j[h]]))
    report(paste0(at, ".se"), se[h], "Standard error")
    if (!is.na(half[1])) {
      report(paste0(at, ".low"), difference[h] - half[h], "Lower 95% limit")
      report(paste0(at, ".high"), difference[h] + half[h], "Upper 95% limit")
    }
    report(paste0(at, ".p"), p[h], "Adjusted P value")
  }
}`,

  report_trend_means: String.raw`# Trend across ordered groups: linear contrast between the means
report_trend_means <- function(id, x, group, scores, equal) {
  keep <- !is.na(x); x <- x[keep]; group <- droplevels(group[keep])
  n <- tapply(x, group, length); m <- tapply(x, group, mean); v <- tapply(x, group, var); v[n == 1] <- 0
  w <- (scores - mean(scores)) / sum((scores - mean(scores))^2)          # weight of each group mean
  if (equal) { df <- sum(n - 1); part <- w^2 * sum((n - 1) * v) / df / n }
  else { part <- w^2 * v / n; df <- sum(part)^2 / sum(part^2 / (n - 1)) }  # each group keeps its own variance
  slope <- sum(w * m); se <- sqrt(sum(part))
  report(paste0(id, ".n"), length(x), "Patients in the test")
  report(paste0(id, ".statistic"), slope / se, "Test statistic t for trend")
  report(paste0(id, ".df"), df, "Degrees of freedom")
  report(paste0(id, ".p"), 2 * pt(-abs(slope / se), df), "P for trend")
  report(paste0(id, ".e1"), slope, "Average change for one step in the order")
  report(paste0(id, ".e1.se"), se, "Standard error")
  report(paste0(id, ".e1.low"), slope - qt(0.975, df) * se, "Lower 95% limit")
  report(paste0(id, ".e1.high"), slope + qt(0.975, df) * se, "Upper 95% limit")
}`,

  report_trend_ranks: String.raw`# Trend across ordered groups: Jonckheere-Terpstra test
report_trend_ranks <- function(id, x, group, exact) {
  keep <- !is.na(x); x <- x[keep]; group <- droplevels(group[keep])
  by <- split(x, group); n <- lengths(by); t <- as.numeric(table(x)); N <- length(x)
  J <- 0
  for (i in seq_along(by)[-1]) for (a in by[seq_len(i - 1)]) J <- J + sum(outer(a, by[[i]], "<")) + sum(outer(a, by[[i]], "==")) / 2
  expected <- (N^2 - sum(n^2)) / 4
  two <- function(v) sum(v * (v - 1)); three <- function(v) sum(v * (v - 1) * (v - 2)); five <- function(v) sum(v * (v - 1) * (2 * v + 5))
  variance <- (five(N) - five(n) - five(t)) / 72 + three(n) * three(t) / (36 * three(N)) + two(n) * two(t) / (8 * two(N))
  z <- (J - expected) / sqrt(variance)
  p <- 2 * pnorm(-abs(z))
  if (exact) {                                   # J is a sum of Mann-Whitney counts: each group against all before it
    chance <- 1
    for (i in seq_along(n)[-1]) {
      m <- sum(n[seq_len(i - 1)]); u <- dwilcox(0:(m * n[i]), m, n[i]); new <- numeric(length(chance) + length(u) - 1)
      for (j in seq_along(u)) { at <- j - 1 + seq_along(chance); new[at] <- new[at] + chance * u[j] }
      chance <- new
    }
    p <- min(1, 2 * min(sum(chance[1:(J + 1)]), sum(chance[(J + 1):length(chance)])))
  }
  report(paste0(id, ".n"), N, "Patients in the test")
  report(paste0(id, ".statistic"), z, "Test statistic z for trend")
  report(paste0(id, ".J"), J, "Jonckheere-Terpstra J")
  report(paste0(id, ".p"), p, "P for trend")
  report(paste0(id, ".e1"), cor(as.integer(group), x, method = "kendall"), "Kendall's tau-b between the order of the groups and the values")
}`,

  report_trend_share: String.raw`# Trend in a proportion across ordered groups: Cochran-Armitage test. yes: TRUE for patients with the event
report_trend_share <- function(id, yes, group, scores, exact) {
  keep <- !is.na(yes); yes <- yes[keep]; group <- droplevels(group[keep])
  events <- as.numeric(tapply(yes, group, sum)); n <- as.numeric(table(group)); N <- sum(n)
  test <- suppressWarnings(prop.trend.test(events, n, scores))
  centred <- scores - sum(n * scores) / N
  slope <- sum(events * centred) / sum(n * centred^2)
  p <- test$p.value
  if (exact) {                                   # every way to share out the events, group sizes held fixed
    x <- if (2 * sum(events) <= N) events else n - events
    m <- sum(x); s <- scores - scores[1]; width <- m * max(s) + 1
    chance <- matrix(0, m + 1, width); chance[1, 1] <- 1
    for (i in seq_along(n)) {
      new <- matrix(0, m + 1, width)
      for (k in 0:min(n[i], m)) {
        rows <- seq_len(m + 1 - k); cols <- seq_len(max(0, width - k * s[i]))
        new[rows + k, cols + k * s[i]] <- new[rows + k, cols + k * s[i]] + dbinom(k, n[i], m / N) * chance[rows, cols]
      }
      chance <- new
    }
    last <- chance[m + 1, ]; middle <- m * sum(n * s)
    p <- min(1, sum(last[abs((seq_len(width) - 1) * N - middle) >= abs(sum(x * s) * N - middle)]) / sum(last))
  }
  report(paste0(id, ".n"), N, "Patients in the test")
  report(paste0(id, ".statistic"), sign(slope) * sqrt(as.numeric(test$statistic)), "Test statistic z for trend")
  report(paste0(id, ".p"), p, "P for trend")
  report(paste0(id, ".e1"), slope, "Change in the proportion for one step in the order")
}`,

  report_trend_order: String.raw`# Trend of ordered categories across ordered groups: linear-by-linear association
report_trend_order <- function(id, x, group, scores) {
  keep <- !is.na(x); x <- x[keep]; group <- droplevels(group[keep])
  r <- cor(x, scores[as.integer(group)]); chi <- (length(x) - 1) * r^2
  report(paste0(id, ".n"), length(x), "Patients in the test")
  report(paste0(id, ".statistic"), chi, "Chi-square for trend")
  report(paste0(id, ".df"), 1, "Degrees of freedom")
  report(paste0(id, ".p"), pchisq(chi, 1, lower.tail = FALSE), "P for trend")
  report(paste0(id, ".e1"), r, "Correlation between the two orders")
}`,

  report_chisq: String.raw`# Chi-square test on a table of counts
report_chisq <- function(id, counts, yates) {
  test <- suppressWarnings(chisq.test(counts, correct = yates))
  report_test(id, test, sum(counts))
  plain <- as.numeric(suppressWarnings(chisq.test(counts, correct = FALSE))$statistic)
  V <- sqrt(plain / (sum(counts) * (min(dim(counts)) - 1)))
  report(paste0(id, ".e1"), V, "Cramer's V")
  if (all(dim(counts) == 2)) report(paste0(id, ".e2"), V * sign(counts[1, 1] * counts[2, 2] - counts[1, 2] * counts[2, 1]), "Phi")
}`,

  report_fisher: String.raw`# Fisher's exact test
report_fisher <- function(id, counts, simulate = FALSE) {
  test <- if (simulate) { set.seed(1); fisher.test(counts, simulate.p.value = TRUE, B = 100000) }
          else fisher.test(counts, workspace = 2e7)
  report(paste0(id, ".n"), sum(counts), "Patients in the test")
  report(paste0(id, ".p"), test$p.value, "P value")
  if (all(dim(counts) == 2)) {
    report(paste0(id, ".e1"), test$estimate, "Odds ratio (conditional estimate)")
    report(paste0(id, ".e1.low"), test$conf.int[1], "Lower 95% limit")
    report(paste0(id, ".e1.high"), test$conf.int[2], "Upper 95% limit")
  }
}`,

  report_category_pairs: String.raw`# The same test on every pair of groups. counts: categories in rows, groups in columns
report_category_pairs <- function(id, counts, test, adjust, simulate = FALSE) {
  pairs <- combn(ncol(counts), 2)
  statistic <- p <- rep(NA, ncol(pairs))
  for (h in seq_len(ncol(pairs))) {
    two <- counts[, pairs[, h]]
    two <- two[rowSums(two) > 0, , drop = FALSE]        # leave out categories that neither group has
    if (nrow(two) < 2) { p[h] <- 1; next }
    if (test == "fisher") {
      if (simulate) set.seed(1)
      p[h] <- (if (simulate) fisher.test(two, simulate.p.value = TRUE, B = 100000) else fisher.test(two, workspace = 2e7))$p.value
    } else {
      result <- suppressWarnings(chisq.test(two, correct = test == "chi_square_yates"))
      statistic[h] <- result$statistic
      p[h] <- result$p.value
    }
  }
  adjusted <- p.adjust(p, adjust)
  report(paste0(id, ".n"), sum(counts), "Patients")
  for (h in seq_len(ncol(pairs))) {
    names <- paste(colnames(counts)[pairs[, h]], collapse = " and ")
    if (!is.na(statistic[h])) report(paste0(id, ".pair", h, ".statistic"), statistic[h], paste("Chi-square:", names))
    report(paste0(id, ".pair", h, ".raw"), p[h], paste("P value before correction:", names))
    report(paste0(id, ".pair", h, ".p"), adjusted[h], paste("Adjusted P value:", names))
  }
}`,

  report_risk: String.raw`# Odds ratio, risk ratio and risk difference. counts: rows no/yes, columns unexposed/exposed
report_risk <- function(id, counts) {
  a <- counts[2, 2]; b <- counts[1, 2]; c <- counts[2, 1]; d <- counts[1, 1]
  report(paste0(id, ".n"), sum(counts), "Patients")
  k <- if (min(a, b, c, d) == 0) 0.5 else 0     # 0.5 is added when a cell is empty
  A <- a + k; B <- b + k; C <- c + k; D <- d + k
  report_ratio(paste0(id, ".e1"), A * D / (B * C), sqrt(1/A + 1/B + 1/C + 1/D), "Odds ratio")
  report_ratio(paste0(id, ".e2"), (A / (A + B)) / (C / (C + D)), sqrt(1/A - 1/(A + B) + 1/C - 1/(C + D)), "Risk ratio")
  p1 <- a / (a + b); p2 <- c / (c + d)
  se <- sqrt(p1 * (1 - p1) / (a + b) + p2 * (1 - p2) / (c + d))
  report(paste0(id, ".e3"), p1 - p2, "Risk difference")
  report(paste0(id, ".e3.se"), se, "Standard error")
  report(paste0(id, ".e3.low"), p1 - p2 - qnorm(0.975) * se, "Lower 95% limit")
  report(paste0(id, ".e3.high"), p1 - p2 + qnorm(0.975) * se, "Upper 95% limit")
}`,

  report_ratio: String.raw`# A ratio with its 95% interval, worked out on the log scale
report_ratio <- function(id, value, se, what, p = TRUE) {
  report(id, value, what)
  report(paste0(id, ".se"), se, "Standard error of the log")
  report(paste0(id, ".low"), value * exp(-qnorm(0.975) * se), "Lower 95% limit")
  report(paste0(id, ".high"), value * exp(qnorm(0.975) * se), "Upper 95% limit")
  if (p) report(paste0(id, ".p"), 2 * pnorm(-abs(log(value) / se)), "P value (Wald)")
}`,

  report_proportion: String.raw`# A proportion with its 95% interval: Wilson, or exact (Clopper-Pearson)
report_proportion <- function(id, x, n, what, exact = FALSE) {
  if (n == 0) return(invisible())
  test <- if (exact) binom.test(x, n) else suppressWarnings(prop.test(x, n, correct = FALSE))
  report(id, x / n, what)
  report(paste0(id, ".low"), test$conf.int[1], "Lower 95% limit")
  report(paste0(id, ".high"), test$conf.int[2], "Upper 95% limit")
}`,

  compare_pairs: String.raw`# Two tests on the same patients: difference in the proportion correct, exact McNemar test
compare_pairs <- function(id, first, second, what, ci) {
  m <- length(first); b <- sum(first & !second); c <- sum(!first & second)
  difference <- (b - c) / m
  se <- sqrt(b + c - (b - c)^2 / m) / m
  report(id, difference, what)
  report(paste0(id, ".se"), se, "Standard error")
  if (ci) {
    report(paste0(id, ".low"), difference - qnorm(0.975) * se, "Lower 95% limit")
    report(paste0(id, ".high"), difference + qnorm(0.975) * se, "Upper 95% limit")
  }
  report(paste0(id, ".p"), if (b + c == 0) 1 else binom.test(b, b + c)$p.value, "P value")
}`,

  report_rate: String.raw`# Events per person-time with an exact Poisson interval
report_rate <- function(id, k, rows, per, who) {
  events <- sum(rows$.event); time <- sum(rows$.time)
  limits <- poisson.test(events, time)$conf.int
  report(paste0(id, ".g", k, ".events"), events, paste("Events:", who))
  report(paste0(id, ".g", k, ".time"), time, "Person-time")
  report(paste0(id, ".e", k), per * events / time, paste("Rate:", who))
  report(paste0(id, ".e", k, ".low"), per * limits[1], "Lower 95% limit")
  report(paste0(id, ".e", k, ".high"), per * limits[2], "Upper 95% limit")
}`,

  report_firth: String.raw`# Firth's penalised logistic regression. X: design matrix, y: 0 or 1
report_firth <- function(id, X, y) {
  k <- ncol(X); n <- nrow(X)
  information <- function(b) { w <- dlogis(drop(X %*% b)); crossprod(X * sqrt(w)) }
  penalised <- function(b) {                    # log-likelihood plus half the log determinant
    eta <- drop(X %*% b)
    sum(plogis(ifelse(y == 1, eta, -eta), log.p = TRUE)) + as.numeric(determinant(information(b))$modulus) / 2
  }
  climb <- function(b, free) {                  # find the best values of the free coefficients
    for (step in 1:5000) {
      p <- plogis(drop(X %*% b)); w <- p * (1 - p); I <- information(b)
      h <- rowSums((X %*% solve(I)) * X) * w
      u <- drop(crossprod(X, y - p + h * (0.5 - p)))
      move <- solve(I[free, free, drop = FALSE], u[free])
      if (max(abs(move)) > 2) move <- move * 2 / max(abs(move))
      b[free] <- b[free] + move
      if (max(abs(move)) < 1e-12) break
    }
    b
  }
  b <- climb(rep(0, k), seq_len(k)); best <- penalised(b); se <- sqrt(diag(solve(information(b))))
  drop_test <- function(s) {                    # penalised likelihood ratio: hold coefficients s at zero
    b0 <- b; b0[s] <- 0
    if (length(s) < k) b0 <- climb(b0, setdiff(seq_len(k), s))
    2 * (best - penalised(b0))
  }
  limit <- function(j, side) {                  # where the profile falls by the chi-square limit
    gap <- function(v) { b1 <- b; b1[j] <- v; 2 * (best - penalised(climb(b1, setdiff(seq_len(k), j)))) - qchisq(0.95, 1) }
    far <- 1; while (gap(b[j] + side * far * se[j]) < 0) far <- far * 1.5
    uniroot(gap, sort(c(b[j], b[j] + side * far * se[j])), tol = 1e-10)$root
  }
  report(paste0(id, ".n"), n, "Patients in the model")
  for (j in 2:k) {
    at <- paste0(id, ".e", j - 1)
    report(at, exp(b[j]), paste("Odds ratio:", colnames(X)[j]))
    report(paste0(at, ".se"), se[j], "Standard error of the coefficient")
    report(paste0(at, ".low"), exp(limit(j, -1)), "Lower 95% limit")
    report(paste0(at, ".high"), exp(limit(j, 1)), "Upper 95% limit")
    report(paste0(at, ".p"), pchisq(drop_test(j), 1, lower.tail = FALSE), "P value")
  }
  whole <- drop_test(2:k)
  report(paste0(id, ".statistic"), whole, "Chi-square for the whole model")
  report(paste0(id, ".df"), k - 1, "Degrees of freedom")
  report(paste0(id, ".p"), pchisq(whole, k - 1, lower.tail = FALSE), "P value for the whole model")
  owner <- attr(X, "assign")
  for (t in seq_len(max(owner))) {
    s <- which(owner == t)
    report(paste0(id, ".term", t, ".p"), pchisq(drop_test(s), length(s), lower.tail = FALSE), "Whole variable")
  }
  report_fit(id, y, plogis(drop(X %*% b)))
}`,

  report_fit: String.raw`# How well predicted risks f match a yes/no outcome y
report_fit <- function(id, y, f) {
  n <- length(y); n1 <- sum(y)
  loglik <- sum(log(ifelse(y == 1, f, 1 - f))); null <- n1 * log(n1 / n) + (n - n1) * log(1 - n1 / n)
  report(paste0(id, ".nagelkerke_r2"), (1 - exp(2 * (null - loglik) / n)) / (1 - exp(2 * null / n)), "Nagelkerke R squared")
  r <- rank(round(f, 12))
  report(paste0(id, ".model_auc"), (sum(r[y == 1]) - n1 * (n1 + 1) / 2) / (n1 * (n - n1)), "Area under the ROC curve of the model")
  # Hosmer-Lemeshow test: observed and expected events in tenths of predicted risk
  q <- quantile(f, 0:10 / 10); q <- q[c(TRUE, diff(q) > 1e-12)]
  if (length(q) > 3) {
    part <- pmin(findInterval(f, q + 1e-12, left.open = TRUE), length(q) - 1); part[part == 0] <- 1
    O <- tapply(y, part, sum); E <- tapply(f, part, sum); size <- tapply(f, part, length)
    hl <- sum((O - E)^2 / E + (O - E)^2 / (size - E))
    report(paste0(id, ".hosmer_lemeshow"), hl, "Hosmer-Lemeshow chi-square")
    report(paste0(id, ".hosmer_lemeshow.p"), pchisq(hl, length(q) - 3, lower.tail = FALSE), "Hosmer-Lemeshow P value")
  }
}`,

  report_levels: String.raw`# Patients (and events) in each category of a predictor
report_levels <- function(id, x, event = NULL) {
  for (k in seq_len(nlevels(x))) {
    inside <- x == levels(x)[k]
    report(paste0(id, ".level", k, ".n"), sum(inside), paste("Patients:", levels(x)[k]))
    if (!is.null(event)) report(paste0(id, ".level", k, ".events"), sum(event[inside]), "Events")
  }
}`,

  report_model: String.raw`# Everything the chapter quotes from a regression model
report_model <- function(id, fit, robust = FALSE) {
  cox <- inherits(fit, "coxph"); linear <- class(fit)[1] == "lm"
  binary <- !cox && !linear && fit$family$family == "binomial"
  b <- coef(fit); V <- vcov(fit)
  if (robust) {                                 # sandwich standard errors (HC0)
    X <- model.matrix(fit); u <- residuals(fit, "response")
    bread <- solve(crossprod(X * sqrt(fitted(fit))))
    V <- bread %*% crossprod(X * u) %*% bread
  }
  slope <- setdiff(names(b)[!is.na(b)], "(Intercept)")
  se <- sqrt(diag(V))[slope]; b <- b[slope]
  crit <- if (linear) qt(0.975, df.residual(fit)) else qnorm(0.975)
  p <- if (linear) 2 * pt(-abs(b / se), df.residual(fit)) else 2 * pnorm(-abs(b / se))
  show <- if (linear) identity else exp
  report(paste0(id, ".n"), if (cox) fit$n else nobs(fit), "Patients in the model")
  for (k in seq_along(b)) {
    at <- paste0(id, ".e", k)
    report(at, show(b[k]), paste(if (linear) "Coefficient:" else "Ratio:", slope[k]))
    report(paste0(at, ".se"), se[k], "Standard error of the coefficient")
    report(paste0(at, ".low"), show(b[k] - crit * se[k]), "Lower 95% limit")
    report(paste0(at, ".high"), show(b[k] + crit * se[k]), "Upper 95% limit")
    report(paste0(at, ".p"), p[k], "P value")
  }
  # Test of the whole model
  if (linear) {
    f <- summary(fit)$fstatistic
    report(paste0(id, ".statistic"), f[1], "F for the whole model")
    report(paste0(id, ".df"), f[2], "Degrees of freedom"); report(paste0(id, ".df2"), f[3], "Second degrees of freedom")
    report(paste0(id, ".p"), pf(f[1], f[2], f[3], lower.tail = FALSE), "P value for the whole model")
    report(paste0(id, ".r2"), summary(fit)$r.squared, "R squared")
    report(paste0(id, ".adjusted_r2"), summary(fit)$adj.r.squared, "Adjusted R squared")
  } else {
    chi <- if (robust) as.numeric(t(b) %*% solve(V[slope, slope]) %*% b)
           else if (cox) 2 * diff(fit$loglik) else fit$null.deviance - fit$deviance
    report(paste0(id, ".statistic"), chi, "Chi-square for the whole model")
    report(paste0(id, ".df"), length(b), "Degrees of freedom")
    report(paste0(id, ".p"), pchisq(chi, length(b), lower.tail = FALSE), "P value for the whole model")
  }
  # Test of each predictor as a whole
  terms <- attr(terms(fit), "term.labels")
  if (robust) {
    owner <- attr(model.matrix(fit), "assign")[match(slope, colnames(model.matrix(fit)))]
    for (k in seq_along(terms)) {
      s <- slope[owner == k]
      report(paste0(id, ".term", k, ".p"), pchisq(as.numeric(t(b[s]) %*% solve(V[s, s]) %*% b[s]), length(s), lower.tail = FALSE), paste("Whole variable:", terms[k]))
    }
  } else {
    each <- drop1(fit, test = if (linear) "F" else "Chisq")
    last <- each[[ncol(each)]]
    for (k in seq_along(terms)) report(paste0(id, ".term", k, ".p"), last[k + 1], paste("Whole variable:", terms[k]))
  }
  if (binary) report_fit(id, fit$y, fitted(fit))
  if (cox) {
    report(paste0(id, ".proportional_hazards.p"), cox.zph(fit)$table["GLOBAL", "p"], "Proportional hazards check")
    report(paste0(id, ".concordance"), concordance(fit)$concordance, "Concordance")
  }
}`,
};
/** The same for a model with a repeated predictor. drop1() would put the repeated column back in place of the one it removes. */
const TERMS = RAW.report_model.slice(RAW.report_model.indexOf("    each <- drop1("), RAW.report_model.indexOf("  }\n  if (binary) report_fit("));
RAW.report_model_repeats = RAW.report_model.replace("report_model <- function", "report_model_repeats <- function").replace(TERMS, () => String.raw`    # Columns that repeat the others stay out while each predictor is tested
    X <- model.matrix(fit); owner <- attr(X, "assign"); ok <- !is.na(coef(fit))
    X <- X[, ok, drop = FALSE]; owner <- owner[ok]
    for (k in seq_along(terms)) {
      df <- sum(owner == k); Z <- X[, owner != k, drop = FALSE]
      if (df == 0) next
      if (linear) {
        more <- sum(lm.fit(Z, fit$model[[1]])$residuals^2) - deviance(fit)
        p <- pf(more / df / (deviance(fit) / df.residual(fit)), df, df.residual(fit), lower.tail = FALSE)
      } else {
        less <- if (!cox) glm.fit(Z, fit$y, family = fit$family, control = list(epsilon = 1e-12))$deviance - fit$deviance
                else 2 * (fit$loglik[2] - if (ncol(Z)) coxph(fit$y ~ Z, ties = "efron", eps = 1e-12)$loglik[2] else fit$loglik[1])
        p <- pchisq(less, df, lower.tail = FALSE)
      }
      report(paste0(id, ".term", k, ".p"), p, paste("Whole variable:", terms[k]))
    }
`);
export const HELPERS: Record<string, Helper> = Object.fromEntries(Object.entries({ ...RAW, ...MEASURE_HELPERS }).map(([k, code]) => [k, { code }]));

/** Helper functions called in `body`, each once, dependencies first. */
export function helpersFor(body: string): string {
  const calls = (code: string): string[] => Object.keys(HELPERS).filter((n) => new RegExp(`(^|[^A-Za-z0-9_.])${n}\\(`).test(code));
  const done: string[] = [];
  const visit = (name: string, path: string[]): void => {
    if (done.includes(name) || path.includes(name)) return;
    for (const d of calls(HELPERS[name].code.replace(`${name} <- function(`, ""))) if (d !== name) visit(d, [...path, name]);
    done.push(name);
  };
  visit("report", []);
  calls(body).forEach((n) => visit(n, []));
  return done.map((n) => HELPERS[n].code).join("\n\n");
}
