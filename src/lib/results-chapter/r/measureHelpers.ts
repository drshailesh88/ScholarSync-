/** R functions for repeated measurements, correlation and agreement. */
const LIMITS = String.raw`report(paste0(name, ".low"), low, "Lower 95% limit"); report(paste0(name, ".high"), high, "Upper 95% limit")`;

export const MEASURE_HELPERS: Record<string, string> = {
  report_paired_t: String.raw`# Paired t test: later minus earlier
report_paired_t <- function(id, later, earlier) {
  test <- t.test(later, earlier, paired = TRUE)
  change <- later - earlier; n <- length(change)
  report_test(id, test, n)
  report(paste0(id, ".e1"), mean(change), "Mean change")
  report(paste0(id, ".e1.se"), test$stderr, "Standard error")
  report(paste0(id, ".e1.low"), test$conf.int[1], "Lower 95% limit")
  report(paste0(id, ".e1.high"), test$conf.int[2], "Upper 95% limit")
  limits <- noncentral(as.numeric(test$statistic), n - 1) / sqrt(n)
  report(paste0(id, ".e2"), mean(change) / sd(change), "Cohen's d for paired data")
  report(paste0(id, ".e2.low"), limits[1], "Lower 95% limit")
  report(paste0(id, ".e2.high"), limits[2], "Upper 95% limit")
}`,

  report_signed_rank: String.raw`# Wilcoxon signed-rank test: later against earlier.
# The changes are rounded first: a computer stores 0.4 - 0.3 and 5.1 - 5.0 as slightly different
# numbers, and without rounding these equal changes would not share a rank.
report_signed_rank <- function(id, later, earlier, places, exact) {
  change <- round(later - earlier, places)
  test <- suppressWarnings(wilcox.test(change, exact = exact, correct = TRUE, conf.int = TRUE, tol.root = 1e-10))
  moved <- change[change != 0]; n <- length(moved)
  report(paste0(id, ".n"), length(change), "Patients")
  report(paste0(id, ".statistic"), test$statistic, "V, the sum of the positive ranks")
  report(paste0(id, ".p"), test$p.value, "P value")
  pairs <- outer(moved, moved, "+") / 2
  report(paste0(id, ".e1"), median(pairs[lower.tri(pairs, diag = TRUE)]), "Median change (Hodges-Lehmann)")
  report(paste0(id, ".e1.low"), test$conf.int[1], "Lower 95% limit")
  report(paste0(id, ".e1.high"), test$conf.int[2], "Upper 95% limit")
  middle <- n * (n + 1) / 4; ties <- table(rank(abs(moved)))
  sigma <- sqrt(n * (n + 1) * (2 * n + 1) / 24 - sum(ties^3 - ties) / 48)
  report(paste0(id, ".e2"), as.numeric(test$statistic) / middle - 1, "Rank-biserial correlation")
  report(paste0(id, ".e3"), abs(as.numeric(test$statistic) - middle) / sigma / sqrt(n), "Effect size r")
}`,

  report_mcnemar: String.raw`# McNemar's test. counts: rows = first occasion, columns = second occasion
report_mcnemar <- function(id, counts, exact) {
  n <- sum(counts)
  if (nrow(counts) > 2) {                       # several categories: Bowker's version
    test <- mcnemar.test(counts); moved <- (counts + t(counts))[upper.tri(counts)] > 0
    chi <- ((counts - t(counts))^2 / (counts + t(counts)))[upper.tri(counts)][moved]
    report(paste0(id, ".n"), n, "Patients")
    report(paste0(id, ".statistic"), sum(chi), "Chi-square"); report(paste0(id, ".df"), sum(moved), "Degrees of freedom")
    report(paste0(id, ".p"), pchisq(sum(chi), sum(moved), lower.tail = FALSE), "P value")
    return(invisible())
  }
  b <- counts[1, 2]; c <- counts[2, 1]
  if (exact) {
    report(paste0(id, ".n"), n, "Patients")
    report(paste0(id, ".p"), binom.test(b, b + c)$p.value, "P value (exact)")
  } else report_test(id, mcnemar.test(counts), n)
  limits <- binom.test(b, b + c)$conf.int
  report(paste0(id, ".e1"), b / c, "Paired odds ratio")
  report(paste0(id, ".e1.low"), limits[1] / (1 - limits[1]), "Lower 95% limit")
  report(paste0(id, ".e1.high"), limits[2] / (1 - limits[2]), "Upper 95% limit")
  change <- (b - c) / n; se <- sqrt(b + c - (b - c)^2 / n) / n
  report(paste0(id, ".e2"), change, "Change in proportion")
  report(paste0(id, ".e2.se"), se, "Standard error")
  report(paste0(id, ".e2.low"), change - qnorm(0.975) * se, "Lower 95% limit")
  report(paste0(id, ".e2.high"), change + qnorm(0.975) * se, "Upper 95% limit")
}`,

  report_cochran: String.raw`# Cochran's Q test. m: one column per occasion, 0 = no and 1 = yes
report_cochran <- function(id, m) {
  k <- ncol(m); C <- colSums(m); R <- rowSums(m)
  Q <- (k - 1) * (k * sum(C^2) - sum(C)^2) / (k * sum(R) - sum(R^2))
  report(paste0(id, ".n"), nrow(m), "Patients")
  report(paste0(id, ".statistic"), Q, "Q"); report(paste0(id, ".df"), k - 1, "Degrees of freedom")
  report(paste0(id, ".p"), pchisq(Q, k - 1, lower.tail = FALSE), "P value")
}`,

  report_friedman: String.raw`# Friedman test. m: one column per occasion
report_friedman <- function(id, m) {
  test <- friedman.test(m)
  report_test(id, test, nrow(m))
  report(paste0(id, ".e1"), as.numeric(test$statistic) / (nrow(m) * (ncol(m) - 1)), "Kendall's W")
}`,

  report_rm_anova: String.raw`# Repeated-measures ANOVA (type III), corrected when Mauchly's test shows unequal spread
report_rm_anova <- function(id, m, group = NULL) {
  colnames(m) <- NULL
  time <- data.frame(time = factor(seq_len(ncol(m))))
  fit <- if (is.null(group)) lm(m ~ 1) else lm(m ~ group, contrasts = list(group = "contr.sum"))
  out <- suppressWarnings(summary(Anova(fit, idata = time, idesign = ~time, type = 3, icontrasts = c("contr.sum", "contr.poly")),
                                  multivariate = FALSE))
  u <- out$univariate.tests; eps <- 1
  if (ncol(m) > 2) {
    mauchly <- out$sphericity.tests["time", "p-value"]; gg <- out$pval.adjustments["time", "GG eps"]
    if (mauchly < 0.05) eps <- if (gg < 0.75) gg else min(1, out$pval.adjustments["time", "HF eps"])
    report(paste0(id, ".mauchly.p"), mauchly, "Mauchly's test of sphericity: P value")
    report(paste0(id, ".epsilon"), gg, "Greenhouse-Geisser epsilon")
  }
  rows <- if (is.null(group)) "time" else c("time", "group:time", "group")
  report(paste0(id, ".n"), nrow(m), "Patients")
  for (k in seq_along(rows)) {
    r <- rows[k]; e <- if (r == "group") 1 else eps
    f <- u[r, "F value"]; df <- u[r, c("num Df", "den Df")] * e
    p <- pf(f, df[1], df[2], lower.tail = FALSE)
    if (k == min(2, length(rows))) {            # the headline: group x time, or time
      report(paste0(id, ".statistic"), f, paste("F for", r))
      report(paste0(id, ".df"), df[1], "Degrees of freedom"); report(paste0(id, ".df2"), df[2], "Second degrees of freedom")
      report(paste0(id, ".p"), p, "P value")
    }
    report(paste0(id, ".e", k), u[r, "Sum Sq"] / (u[r, "Sum Sq"] + u[r, "Error SS"]), paste("Partial eta squared:", r))
    report(paste0(id, ".e", k, ".p"), p, "P value")
    report(paste0(id, ".effect", k, ".F"), f, paste("F for", r))
    report(paste0(id, ".effect", k, ".df"), df[1], "Degrees of freedom")
    report(paste0(id, ".effect", k, ".df2"), df[2], "Second degrees of freedom")
  }
}`,

  report_occasions: String.raw`# Every pair of occasions, P values corrected by Bonferroni's method
report_occasions <- function(id, m, method, places = NULL, exact = NULL) {
  pairs <- combn(ncol(m), 2)
  if (method != "mcnemar_exact")                # later minus earlier, in order of the later occasion
    pairs <- do.call(cbind, lapply(2:ncol(m), function(later) rbind(later, 1:(later - 1))))
  found <- list()
  for (h in seq_len(ncol(pairs))) {
    a <- m[, pairs[1, h]]; b <- m[, pairs[2, h]]; n <- length(a)
    if (method == "paired_t") {
      t <- t.test(a, b, paired = TRUE); x <- c(mean(a - b), t$conf.int, t$p.value, t$stderr)
    } else if (method == "wilcoxon_signed_rank") {
      change <- round(a - b, places[h])         # so that equal changes share a rank
      t <- suppressWarnings(wilcox.test(change, exact = exact[h], correct = TRUE, conf.int = TRUE, tol.root = 1e-10))
      d <- change[change != 0]; w <- outer(d, d, "+") / 2
      x <- c(median(w[lower.tri(w, diag = TRUE)]), t$conf.int, t$p.value, NA)
    } else {                                    # yes/no: change in proportion, exact McNemar test
      up <- sum(a == 0 & b == 1); down <- sum(a == 1 & b == 0)
      if (up + down == 0) next
      se <- sqrt(up + down - (up - down)^2 / n) / n
      x <- c((up - down) / n, (up - down) / n + c(-1, 1) * qnorm(0.975) * se, binom.test(up, up + down)$p.value, se)
    }
    found[[length(found) + 1]] <- x
  }
  report(paste0(id, ".n"), nrow(m), "Patients")
  for (h in seq_along(found)) {
    x <- found[[h]]; name <- paste0(id, ".e", h); low <- x[2]; high <- x[3]
    report(name, x[1], "Difference between two occasions")
    if (!is.na(x[5])) report(paste0(name, ".se"), x[5], "Standard error")
    ${LIMITS}
    report(paste0(name, ".p"), min(1, x[4] * ncol(pairs)), "Corrected P value")
  }
}`,

  report_mixed: String.raw`# Mixed model: tests of each effect, coefficients, changes from the first visit, group differences
report_mixed <- function(id, fit, main) {
  tests <- anova(fit, type = 3); b <- summary(fit)$coefficients[-1, , drop = FALSE]
  report(paste0(id, ".n"), nlevels(fit@frame$patient), "Patients")
  report(paste0(id, ".statistic"), tests[main, "F value"], paste("F for", main))
  report(paste0(id, ".df"), tests[main, "NumDF"], "Degrees of freedom")
  report(paste0(id, ".df2"), tests[main, "DenDF"], "Second degrees of freedom (Satterthwaite)")
  report(paste0(id, ".p"), tests[main, "Pr(>F)"], "P value")
  line <- function(name, est, se, df, p, what) {
    report(name, est, what); report(paste0(name, ".se"), se, "Standard error")
    low <- est - qt(0.975, df) * se; high <- est + qt(0.975, df) * se
    ${LIMITS}
    report(paste0(name, ".p"), p, "P value")
  }
  for (k in seq_len(nrow(b))) line(paste0(id, ".e", k), b[k, 1], b[k, 2], b[k, 3], b[k, 5], rownames(b)[k])
  for (k in seq_len(nrow(tests))) {
    report(paste0(id, ".effect", k, ".F"), tests[k, "F value"], paste("F for", rownames(tests)[k]))
    report(paste0(id, ".effect", k, ".df2"), tests[k, "DenDF"], "Second degrees of freedom")
    report(paste0(id, ".effect", k, ".p"), tests[k, "Pr(>F)"], "P value")
  }
  # Fitted mean of each group at each visit, and differences between them
  grid <- expand.grid(time = levels(fit@frame$time), group = if (is.null(fit@frame$group)) "All" else levels(fit@frame$group))
  X <- model.matrix(delete.response(terms(fit)), grid)
  contrast <- function(name, a, b, what) {
    r <- contest1D(fit, X[a, ] - X[b, ])
    line(name, r$Estimate, r$"Std. Error", r$df, r$"Pr(>|t|)", what)
  }
  visits <- nlevels(grid$time); groups <- nrow(grid) / visits; k <- 0
  for (g in seq_len(groups)) for (v in 2:visits)
    contrast(paste0(id, ".change", k <- k + 1), (g - 1) * visits + v, (g - 1) * visits + 1, paste("Change to", grid$time[v], "-", grid$group[(g - 1) * visits + 1]))
  k <- 0
  if (groups > 1) for (v in seq_len(visits)) for (i in 1:(groups - 1)) for (j in (i + 1):groups)
    contrast(paste0(id, ".gap", k <- k + 1), (j - 1) * visits + v, (i - 1) * visits + v, paste("Between groups at", grid$time[v]))
}`,

  report_correlation: String.raw`# Correlation with a 95% interval from Fisher's z
report_correlation <- function(id, x, y, method) {
  keep <- !is.na(x) & !is.na(y); x <- x[keep]; y <- y[keep]; n <- length(x)
  test <- suppressWarnings(cor.test(x, y, method = method))
  r <- as.numeric(test$estimate)
  spread <- switch(method, pearson = 1 / sqrt(n - 3), spearman = sqrt((1 + r^2 / 2) / (n - 3)), kendall = sqrt(0.437 / (n - 4)))
  value <- as.numeric(test$statistic); p <- test$p.value
  if (method == "spearman" && (anyDuplicated(x) || anyDuplicated(y) || n > 1290)) {
    value <- r * sqrt((n - 2) / (1 - r^2)); p <- 2 * pt(-abs(value), n - 2)   # with ties R uses t
  }
  report(paste0(id, ".n"), n, "Patients with both values")
  report(paste0(id, ".statistic"), value, "Test statistic")
  if (method != "kendall") report(paste0(id, ".df"), n - 2, "Degrees of freedom")
  report(paste0(id, ".p"), p, "P value")
  report(paste0(id, ".e1"), r, paste("Correlation:", method))
  report(paste0(id, ".e1.low"), tanh(atanh(r) - qnorm(0.975) * spread), "Lower 95% limit")
  report(paste0(id, ".e1.high"), tanh(atanh(r) + qnorm(0.975) * spread), "Upper 95% limit")
  if (method == "pearson") report(paste0(id, ".e2"), r^2, "R squared")
}`,

  report_kappa: String.raw`# Cohen's kappa, plain or with quadratic weights
report_kappa <- function(id, counts, weighted) {
  n <- sum(counts); p <- counts / n; k <- nrow(p); r <- rowSums(p); c <- colSums(p)
  gap <- abs(row(p) - col(p)) / (k - 1)
  w <- if (weighted) 1 - gap^2 else (gap == 0) * 1
  po <- sum(w * p); pe <- sum(w * outer(r, c)); kappa <- (po - pe) / (1 - pe)
  mix <- outer(as.numeric(w %*% c), as.numeric(t(w) %*% r), "+")
  se <- sqrt((sum(p * (w - mix * (1 - kappa))^2) - (kappa - pe * (1 - kappa))^2) / (n * (1 - pe)^2))
  null <- sqrt((sum(outer(r, c) * (w - mix)^2) - pe^2) / (n * (1 - pe)^2))   # if there were no agreement
  report(paste0(id, ".n"), n, "Patients rated by both")
  report(paste0(id, ".agreement"), sum(diag(p)), "Proportion on which both agreed")
  report(paste0(id, ".statistic"), kappa / null, "z"); report(paste0(id, ".p"), 2 * pnorm(-abs(kappa / null)), "P value")
  report(paste0(id, ".e1"), kappa, "Kappa"); report(paste0(id, ".e1.se"), se, "Standard error")
  report(paste0(id, ".e1.low"), kappa - qnorm(0.975) * se, "Lower 95% limit")
  report(paste0(id, ".e1.high"), min(1, kappa + qnorm(0.975) * se), "Upper 95% limit")
}`,

  report_fleiss: String.raw`# Fleiss' kappa for three or more raters
report_fleiss <- function(id, m) {
  m <- m[complete.cases(m), ]; n <- nrow(m); k <- ncol(m)
  counts <- sapply(sort(unique(as.vector(m))), function(v) rowSums(m == v))
  share <- colSums(counts) / (n * k); pe <- sum(share^2)
  po <- (sum(counts^2) - n * k) / (n * k * (k - 1)); kappa <- (po - pe) / (1 - pe)
  pq <- share * (1 - share)
  se <- sqrt(2) / (sum(pq) * sqrt(n * k * (k - 1))) * sqrt(sum(pq)^2 - sum(pq * (1 - 2 * share)))
  report(paste0(id, ".n"), n, "Patients rated by all")
  report(paste0(id, ".statistic"), kappa / se, "z"); report(paste0(id, ".p"), 2 * pnorm(-abs(kappa / se)), "P value")
  report(paste0(id, ".e1"), kappa, "Kappa"); report(paste0(id, ".e1.se"), se, "Standard error")
  report(paste0(id, ".e1.low"), kappa - qnorm(0.975) * se, "Lower 95% limit")
  report(paste0(id, ".e1.high"), min(1, kappa + qnorm(0.975) * se), "Upper 95% limit")
}`,

  report_icc: String.raw`# Intraclass correlation (Shrout and Fleiss). The first line is ICC(2,1): absolute agreement
report_icc <- function(id, m) {
  m <- m[complete.cases(m), ]; n <- nrow(m); k <- ncol(m)
  long <- data.frame(y = as.vector(m), case = factor(rep(1:n, k)), rater = factor(rep(1:k, each = n)))
  ms <- summary(aov(y ~ case + rater, long))[[1]][, "Mean Sq"]
  B <- ms[1]; J <- ms[2]; E <- ms[3]; dfe <- (n - 1) * (k - 1)
  W <- (J * (k - 1) + E * dfe) / (n * (k - 1))
  one <- (B - W) / (B + (k - 1) * W); two <- (B - E) / (B + (k - 1) * E + k * (J - E) / n); three <- (B - E) / (B + (k - 1) * E)
  a <- 0.025
  F1 <- c(B / W / qf(1 - a, n - 1, n * (k - 1)), B / W * qf(1 - a, n * (k - 1), n - 1))
  F3 <- c(B / E / qf(1 - a, n - 1, dfe), B / E * qf(1 - a, dfe, n - 1))
  single <- function(f) (f - 1) / (f + k - 1); average <- function(f) 1 - 1 / f
  s <- n * (1 + (k - 1) * two) - k * two; j <- k * two * J / E
  v <- dfe * (j + s)^2 / ((n - 1) * j^2 + s^2)                     # Satterthwaite degrees of freedom
  fu <- qf(1 - a, n - 1, v); fl <- qf(1 - a, v, n - 1); base <- k * J + (n * k - k - n) * E
  two_ci <- c(n * (B - fu * E) / (fu * base + n * B), n * (fl * B - E) / (base + n * fl * B))
  p1 <- pf(B / W, n - 1, n * (k - 1), lower.tail = FALSE); p3 <- pf(B / E, n - 1, dfe, lower.tail = FALSE)
  all <- list("ICC(2,1)" = c(two, two_ci, p3), "ICC(1,1)" = c(one, single(F1), p1), "ICC(3,1)" = c(three, single(F3), p3),
              "ICC(1,k)" = c((B - W) / B, average(F1), p1),
              "ICC(2,k)" = c((B - E) / (B + (J - E) / n), two_ci * k / (1 + two_ci * (k - 1)), p3),
              "ICC(3,k)" = c((B - E) / B, average(F3), p3))
  report(paste0(id, ".n"), n, "Patients measured by all")
  report(paste0(id, ".statistic"), B / E, "F"); report(paste0(id, ".df"), n - 1, "Degrees of freedom")
  report(paste0(id, ".df2"), dfe, "Second degrees of freedom"); report(paste0(id, ".p"), p3, "P value")
  for (h in seq_along(all)) {
    x <- all[[h]]; name <- paste0(id, ".e", h); low <- x[2]; high <- x[3]
    report(name, x[1], names(all)[h])
    ${LIMITS}
    report(paste0(name, ".p"), x[4], "P value")
  }
}`,

  report_alpha: String.raw`# Cronbach's alpha, with Feldt's interval
report_alpha <- function(id, m) {
  m <- m[complete.cases(m), ]; n <- nrow(m); k <- ncol(m)
  alpha <- function(x) ncol(x) / (ncol(x) - 1) * (1 - sum(apply(x, 2, var)) / var(rowSums(x)))
  a <- alpha(m); r <- mean(cor(m)[lower.tri(diag(k))])
  report(paste0(id, ".n"), n, "Patients who answered every item")
  report(paste0(id, ".e1"), a, "Cronbach's alpha")
  report(paste0(id, ".e1.low"), 1 - (1 - a) * qf(0.975, n - 1, (n - 1) * (k - 1)), "Lower 95% limit")
  report(paste0(id, ".e1.high"), 1 - (1 - a) * qf(0.025, n - 1, (n - 1) * (k - 1)), "Upper 95% limit")
  report(paste0(id, ".e2"), k * r / (1 + (k - 1) * r), "Standardised alpha")
  for (j in 1:k) {
    name <- paste0(id, ".item", j); rest <- m[, -j, drop = FALSE]
    report(paste0(name, ".mean"), mean(m[, j]), "Mean of the item"); report(paste0(name, ".sd"), sd(m[, j]), "Standard deviation")
    report(paste0(name, ".r"), cor(m[, j], rowSums(rest)), "Correlation with the other items")
    if (k > 2) report(paste0(name, ".alpha"), alpha(rest), "Alpha without this item")
  }
}`,

  report_bland_altman: String.raw`# Bland-Altman: mean difference and limits of agreement
report_bland_altman <- function(id, x, y) {
  d <- na.omit(x - y); n <- length(d); s <- sd(d)
  report_test(id, t.test(d), n)
  value <- mean(d) + c(0, -1.96, 1.96) * s
  se <- s * sqrt(c(1 / n, rep(1 / n + 1.96^2 / (2 * (n - 1)), 2)))
  for (k in 1:3) {
    name <- paste0(id, ".e", k); low <- value[k] - qt(0.975, n - 1) * se[k]; high <- value[k] + qt(0.975, n - 1) * se[k]
    report(name, value[k], c("Mean difference", "Lower limit of agreement", "Upper limit of agreement")[k])
    report(paste0(name, ".se"), se[k], "Standard error")
    ${LIMITS}
  }
}`,
};
