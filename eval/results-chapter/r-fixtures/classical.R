# Reference results for descriptive, compare, categorical, paired, correlation
# and agreement, computed by R and written as JSON for the vitest tests.
#
#   Rscript eval/results-chapter/r-fixtures/classical.R [extra library path]
#
# Needs: jsonlite, car, psych, effectsize, coin, plus irr, DescTools, dunn.test
# and PMCMRplus (from CRAN). Each case holds the function to call, its
# arguments, and the values expected at given places in the StatResult.
args <- commandArgs(TRUE)
if (length(args)) .libPaths(c(args[1], .libPaths()))
suppressMessages({
  library(jsonlite); library(car); library(psych); library(effectsize); library(coin)
  library(irr); library(DescTools)
})
out <- "src/lib/results-chapter/stats/__tests__/fixtures/classical.json"
cases <- list()
v <- function(x) I(as.numeric(x))          # always a JSON array
g <- function(l) unname(lapply(l, v))       # list of groups
m <- function(t) unname(lapply(seq_len(nrow(t)), function(i) I(as.numeric(t[i, ]))))
add <- function(id, fn, args, expect) {
  expect <- lapply(expect, function(e) unname(as.numeric(e)))
  expect <- expect[vapply(expect, function(e) length(e) >= 1 && !anyNA(e), TRUE)]
  stopifnot(length(expect) > 0)
  cases[[length(cases) + 1]] <<- list(id = id, fn = fn, args = args, expect = expect)
}
# Decimal places in the data, and differences rounded to them: R's own x - y leaves 0.3 - 0.2 and 5.1 - 5.0 unequal.
places <- function(...) { x <- c(...); k <- 0; while (k < 12 && any(abs(x - round(x, k)) > 1e-15 * abs(x))) k <- k + 1; k }
settle <- function(x, y, k = places(x, y)) round(x - y, k)
quiet <- function(e) suppressMessages(suppressWarnings(e))
est <- function(name, value, ci = NULL, p = NULL) {
  r <- list(value); names(r) <- paste0("est.", name, ".value")
  if (!is.null(ci)) { r[[paste0("est.", name, ".ci.low")]] <- ci[1]; r[[paste0("est.", name, ".ci.high")]] <- ci[2] }
  if (!is.null(p)) r[[paste0("est.", name, ".p")]] <- p
  r
}

# ── Data ───────────────────────────────────────────────────────────────────
set.seed(20260101)
one <- list(
  iris = iris$Sepal.Length, mpg = mtcars$mpg, ozone = na.omit(airquality$Ozone), rivers = as.numeric(rivers),
  islands = as.numeric(islands), women = women$height, precip = as.numeric(precip),
  n3 = c(1.2, 3.4, 9.1), n4 = c(5, 5, 7, 12), n5 = c(2.1, 8, 3.3, 4.7, 5), n6 = c(1, 2, 2, 3, 9, 11),
  n11 = round(rnorm(11), 4), n12 = round(rexp(12), 4), cauchy = round(rcauchy(60), 3),
  ties = sample(1:5, 80, TRUE), offset = 1e6 + round(rnorm(30), 3), big = round(rlnorm(700), 5), huge = round(rnorm(4000), 6)
)
pairs2 <- list(
  sleep = split(sleep$extra, sleep$group), tooth = split(ToothGrowth$len, ToothGrowth$supp),
  mpg_am = split(mtcars$mpg, mtcars$am), hp_vs = split(mtcars$hp, mtcars$vs),
  tiny = list(c(1.1, 2.3), c(4.2, 5.9, 7.7)), t33 = list(c(1, 5, 9), c(2.5, 3.5, 11)),
  distinct = list(round(rnorm(12, 1), 5), round(rnorm(17), 5)), d49 = list(round(rnorm(49, .4), 6), round(rnorm(45), 6)),
  unbalanced = list(round(rnorm(6, 2, 5), 2), round(rnorm(140), 2)), heavy = list(round(rt(40, 1.5), 3), round(rt(33, 1.5) + 1, 3)),
  likert = list(sample(1:5, 60, TRUE), sample(1:5, 75, TRUE, c(1, 1, 2, 3, 3))), far = list(round(rnorm(80, 9), 3), round(rnorm(80), 3)),
  offset = list(1e5 + round(rnorm(20), 2), 1e5 + .5 + round(rnorm(25), 2)), big = list(round(rnorm(600), 2), round(rnorm(900, .1), 2)),
  ties_small = list(c(1, 2, 2, 3, 5), c(2, 4, 5, 5, 6, 8, 8))
)
many <- list(
  plant = split(PlantGrowth$weight, PlantGrowth$group), chick = split(chickwts$weight, chickwts$feed),
  sprays = split(InsectSprays$count, InsectSprays$spray), iris = split(iris$Sepal.Width, iris$Species),
  air = lapply(split(airquality$Ozone, airquality$Month), function(x) x[!is.na(x)]),
  tooth = split(ToothGrowth$len, ToothGrowth$dose), warp = split(warpbreaks$breaks, warpbreaks$tension),
  small = list(c(1.2, 3.1), c(4.4, 2.2, 5.1), c(9, 7.7)), unequal = list(round(rnorm(5, 0, 1), 3), round(rnorm(50, 1, 6), 3), round(rnorm(15, 2, 2), 3), round(rnorm(9, 0, .3), 3)),
  heavy = lapply(1:4, function(i) round(rt(12 + i, 2) + i / 3, 2)), two = split(mtcars$qsec, mtcars$am)
)

# ── Descriptive ────────────────────────────────────────────────────────────
for (nm in names(one)) {
  x <- as.numeric(one[[nm]]); n <- length(x); ci <- t.test(x)$conf.int
  q <- quantile(x, c(.25, .5, .75), type = 7); q6 <- quantile(x, c(.25, .5, .75), type = 6)
  add(nm, "describe", list(v(x)), list(n = n, details.mean = mean(x), details.sd = sd(x), details.se = sd(x) / sqrt(n),
    details.median = median(x), details.q1 = q[1], details.q3 = q[3], details.min = min(x), details.max = max(x),
    details.skewness = if (n > 2) psych::skew(x, type = 2) else NA, details.kurtosis = if (n > 3) psych::kurtosi(x, type = 2) else NA,
    details.skewnessMoment = psych::skew(x, type = 1), details.kurtosisMoment = psych::kurtosi(x, type = 1),
    est.mean.ci.low = ci[1], est.mean.ci.high = ci[2]))
  add(paste0(nm, "_type6"), "describe", list(v(x), list(quartileType = 6, confLevel = .9)),
    list(details.q1 = q6[1], details.q3 = q6[3], est.mean.ci.low = t.test(x, conf.level = .9)$conf.int[1]))
  s <- shapiro.test(x); add(nm, "shapiroWilk", list(v(x)), list(statistic.value = s$statistic, p = s$p.value))
}
for (nm in names(many)) {
  l <- many[[nm]]; y <- unlist(l); f <- factor(rep(seq_along(l), lengths(l)))
  for (ce in c("median", "mean")) { r <- quiet(leveneTest(y, f, center = ce)); if (is.finite(r[1, 2]) && r[1, 2] < 1e6)
    add(paste(nm, ce), "levene", list(g(l), list(center = ce)), list(statistic.value = r[1, 2], `statistic.df.0` = r[1, 1], `statistic.df.1` = r[2, 1], p = r[1, 3])) }
  b <- bartlett.test(l); add(nm, "bartlett", list(g(l)), list(statistic.value = b$statistic, statistic.df = b$parameter, p = b$p.value))
}
for (nm in names(pairs2)) { p <- pairs2[[nm]]; r <- var.test(p[[1]], p[[2]])
  add(nm, "varianceRatio", g(p), c(list(statistic.value = r$statistic, p = r$p.value), est("variance_ratio", r$estimate, r$conf.int))) }

# ── Two groups ─────────────────────────────────────────────────────────────
nct_ci <- function(t, df, level = .95) { # noncentrality limits by root finding on R's own pt
  a <- (1 - level) / 2; w <- 6 + 3 * abs(t) / sqrt(df)
  c(uniroot(function(d) pt(t, df, d, lower.tail = FALSE) - a, c(t - w, t), tol = 1e-13)$root,
    uniroot(function(d) pt(t, df, d) - a, c(t, t + w), tol = 1e-13)$root)
}
for (nm in names(pairs2)) {
  x <- as.numeric(pairs2[[nm]][[1]]); y <- as.numeric(pairs2[[nm]][[2]]); n1 <- length(x); n2 <- length(y)
  for (vr in c(TRUE, FALSE)) for (lv in c(.95, .99)) {
    r <- t.test(x, y, var.equal = vr, conf.level = lv)
    e <- c(list(statistic.value = r$statistic, statistic.df = r$parameter, p = r$p.value),
      est("mean_difference", mean(x) - mean(y), r$conf.int), list(est.mean_difference.se = r$stderr))
    tp <- t.test(x, y, var.equal = TRUE)$statistic; sc <- sqrt(1 / n1 + 1 / n2)
    if (abs(tp) < 30) { ci <- nct_ci(tp, n1 + n2 - 2, lv) * sc; e <- c(e, est("cohens_d", cohens_d(x, y)$Cohens_d, ci), est("hedges_g", hedges_g(x, y)$Hedges_g)) }
    add(paste(nm, if (vr) "student" else "welch", lv), "tTest", list(v(x), v(y), list(variant = if (vr) "student" else "welch", confLevel = lv)), e)
  }
  hl <- median(outer(x, y, "-"))
  r <- quiet(wilcox.test(x, y, conf.int = TRUE, tol.root = 1e-13))
  rb <- quiet(rank_biserial(x, y))
  add(nm, "mannWhitney", list(v(x), v(y)), c(list(statistic.value = r$statistic, p = r$p.value), est("hodges_lehmann", hl, r$conf.int),
    est("rank_biserial", rb$r_rank_biserial, if (abs(rb$r_rank_biserial) < 1) c(rb$CI_low, rb$CI_high))))
  r <- quiet(wilcox.test(x, y, exact = FALSE, correct = FALSE, conf.int = TRUE, tol.root = 1e-13, conf.level = .9))
  add(paste(nm, "spss"), "mannWhitney", list(v(x), v(y), list(mode = "asymptotic", continuity = FALSE, confLevel = .9)),
    c(list(p = r$p.value), est("hodges_lehmann", hl, r$conf.int)))
  if (n1 * n2 < 5000) {
    r <- wilcox_test(c(x, y) ~ factor(rep(1:2, c(n1, n2))), distribution = "exact")
    add(paste(nm, "permutation"), "mannWhitney", list(v(x), v(y), list(mode = "exact")), list(details.pExact = pvalue(r), details.z = statistic(r)))
  }
}
for (nm in c("mpg", "n4", "women")) { x <- one[[nm]]; r <- t.test(x, mu = 4); tt <- r$statistic
  add(nm, "oneSampleT", list(v(x), 4), c(list(statistic.value = tt, p = r$p.value), est("mean", mean(x), r$conf.int),
    if (abs(tt) < 30) est("cohens_d", (mean(x) - 4) / sd(x), nct_ci(tt, length(x) - 1) / sqrt(length(x))) else list())) }

# R's ptukey has an absolute error of up to 1e-7 at low df (see distributions.R),
# too coarse for small p. This is the same double integral by nested quadrature.
ptukey_ref <- function(q, k, d) {
  z <- seq(-10, 10, by = .1)
  tail1 <- function(w) vapply(w, function(w1) { b <- z + w1 / 2; k * .1 * sum(dnorm(b) * pnorm(b)^(k - 1) * -expm1((k - 1) * log1p(-pnorm(b - w1) / pnorm(b)))) }, 0)
  ld <- function(s) log(2 * d * s) + dchisq(d * s^2, d, log = TRUE)
  f <- function(u) exp(ld(exp(u)) + u) * tail1(q * exp(u))
  br <- c(-12, -6, -4, -3, -2, -1.5, -1, -.75, -.5, -.25, 0, .25, .5, 1, 2)
  r <- sum(mapply(function(a, b) integrate(f, a, b, rel.tol = 1e-12, abs.tol = 0, subdivisions = 500, stop.on.error = FALSE)$value, head(br, -1), tail(br, -1)))
  base <- ptukey(q, k, d, lower.tail = FALSE)
  stopifnot(is.nan(base) || abs(r - base) < 1e-5)
  r
}

# ── Many groups ────────────────────────────────────────────────────────────
for (nm in names(many)) {
  l <- lapply(many[[nm]], as.numeric); y <- unlist(l); k <- length(l); f <- factor(rep(sprintf("g%d", seq_along(l)), lengths(l))); N <- length(y)
  a <- aov(y ~ f); s <- summary(a)[[1]]
  add(nm, "anova", list(g(l)), c(list(statistic.value = s[1, 4], statistic.df.0 = s[1, 1], statistic.df.1 = s[2, 1], p = s[1, 5],
    details.ssBetween = s[1, 2], details.ssWithin = s[2, 2]), est("eta_squared", eta_squared(a, partial = FALSE)$Eta2), est("omega_squared", max(0, omega_squared(a, partial = FALSE)$Omega2))))
  w <- oneway.test(y ~ f); add(nm, "welchAnova", list(g(l)), list(statistic.value = w$statistic, statistic.df.0 = w$parameter[1], statistic.df.1 = w$parameter[2], p = w$p.value))
  kr <- kruskal.test(y, f); add(nm, "kruskalWallis", list(g(l)), c(list(statistic.value = kr$statistic, statistic.df = kr$parameter, p = kr$p.value), est("epsilon_squared", rank_epsilon_squared(y, f)$rank_epsilon_squared)))
  cmp <- function(field, M) { r <- list(); i <- 0; for (a in 1:(k - 1)) for (b in (a + 1):k) { r[[sprintf("details.comparisons.%d.%s", i, field)]] <- M[b, a]; i <- i + 1 }; r }
  tk <- TukeyHSD(a)$f; full <- function(col) { M <- matrix(NA, k, k); i <- 1; for (a in 1:(k - 1)) for (b in (a + 1):k) { M[b, a] <- tk[i, col]; i <- i + 1 }; M }
  keep <- function(l, lim) l[vapply(l, function(z) is.finite(z) && z > lim, TRUE)]
  neg <- function(l) lapply(l, function(z) -z)
  sp <- sqrt(s[2, 3]); th <- matrix(NA, k, k); pa <- full("p adj")
  for (a1 in 1:(k - 1)) for (b in (a1 + 1):k) { th[b, a1] <- ptukey_ref(abs(mean(l[[a1]]) - mean(l[[b]])) / (sp * sqrt((1 / length(l[[a1]]) + 1 / length(l[[b]])) / 2)), k, N - k); stopifnot(abs(th[b, a1] - pa[b, a1]) < 1e-5) }
  add(nm, "postHoc", list(g(l), list(method = "tukey")), c(keep(cmp("pAdjusted", th), 1e-14), neg(cmp("difference", full("diff"))),
    if (N - k > 6) c(neg(cmp("ci.low", full("upr"))), neg(cmp("ci.high", full("lwr")))) else list()))
  gh <- matrix(NA, k, k); se <- gh; lo <- gh; mn <- sapply(l, mean); vn <- sapply(l, function(z) var(z) / length(z)); nn <- lengths(l)
  for (a1 in 1:(k - 1)) for (b in (a1 + 1):k) { sv <- vn[a1] + vn[b]; d <- sv^2 / (vn[a1]^2 / (nn[a1] - 1) + vn[b]^2 / (nn[b] - 1))
    gh[b, a1] <- ptukey_ref(abs(mn[a1] - mn[b]) / sqrt(sv / 2), k, d); if (d > 6) lo[b, a1] <- (mn[a1] - mn[b]) - qtukey(.95, k, d) * sqrt(sv / 2) }
  if (requireNamespace("PMCMRplus", quietly = TRUE)) { pg <- quiet(PMCMRplus::gamesHowellTest(y, f))$p.value; for (a1 in 1:(k - 1)) for (b in (a1 + 1):k) stopifnot(is.nan(pg[b - 1, a1]) || abs(pg[b - 1, a1] - gh[b, a1]) < 1e-5) }
  ex <- c(keep(cmp("pAdjusted", gh), 1e-14), Filter(function(z) !is.na(z), cmp("ci.low", lo)))
  add(nm, "postHoc", list(g(l), list(method = "games_howell")), ex)
  sq <- function(P) { M <- matrix(NA, k, k); for (a1 in 1:(k - 1)) for (b in (a1 + 1):k) M[b, a1] <- P[b - 1, a1]; M }
  for (ad in c("bonferroni", "holm", "lsd")) for (po in c(TRUE, FALSE)) {
    P <- pairwise.t.test(y, f, p.adjust.method = if (ad == "lsd") "none" else ad, pool.sd = po)$p.value
    add(paste(nm, po), "postHoc", list(g(l), list(method = ad, pooled = po)), cmp("pAdjusted", sq(P)))
  }
  bf <- quiet(PostHocTest(a, method = "bonferroni"))$f; tk <- bf
  add(nm, "postHoc", list(g(l), list(method = "bonferroni")), c(neg(cmp("ci.low", full("upr.ci"))), neg(cmp("ci.high", full("lwr.ci")))))
  capture.output(du <- dunn.test::dunn.test(y, f, method = "none", altp = TRUE))
  Z <- matrix(NA, k, k); Pd <- Z; i <- 1; for (b in 2:k) for (a1 in 1:(b - 1)) { Z[b, a1] <- du$Z[i]; Pd[b, a1] <- 2 * pnorm(-abs(du$Z[i])); i <- i + 1 }
  add(nm, "postHoc", list(g(l), list(method = "dunn", adjust = "none")), c(cmp("statistic", Z), cmp("p", Pd)))
  P2 <- quiet(PMCMRplus::kwAllPairsDunnTest(y, f, p.adjust.method = "holm"))$p.value
  add(nm, "postHoc", list(g(l), list(method = "dunn", adjust = "holm")), cmp("pAdjusted", sq(P2)))
}
for (i in 1:4) { p <- round(runif(3 + i)^3, 5); for (me in c("bonferroni", "holm", "BH")) { a <- p.adjust(p, me); names(a) <- seq_along(a) - 1; add(paste(i, me), "pAdjust", list(v(p), tolower(me)), as.list(a)) } }

# ── Counts ─────────────────────────────────────────────────────────────────
T22 <- list(a = c(10, 20, 30, 15), b = c(3, 1, 1, 3), c = c(0, 12, 7, 9), d = c(120, 340, 95, 410), e = c(1, 9, 11, 3), f = c(500, 3, 480, 21), g = c(8, 0, 2, 5), h = c(5, 5, 5, 5),
  berkeley = as.numeric(UCBAdmissions[, , 1]), aspirin = c(104, 10933, 189, 10845))
for (nm in names(T22)) {
  t <- matrix(T22[[nm]], 2, byrow = TRUE)
  for (y in c(TRUE, FALSE)) { r <- quiet(chisq.test(t, correct = y)); add(paste(nm, y), "chiSquare", list(m(t), list(yates = y)),
    c(list(statistic.value = r$statistic, statistic.df = 1, p = r$p.value, details.minExpected = min(r$expected)), est("cramers_v", quiet(CramerV(t))))) }
  fi <- fisher.test(t); fi2 <- fisher.test(t, conf.level = .9)
  # fisher.test solves its odds ratio only to about 1e-4, so solve the same equations tightly.
  mm <- sum(t[, 1]); nn <- sum(t[, 2]); kk <- sum(t[1, ]); x <- t[1, 1]; lo <- max(0, kk - nn); hi <- min(kk, mm); su <- lo:hi; lg <- dhyper(su, mm, nn, kk, TRUE)
  dn <- function(b) { d <- lg + b * su; d <- exp(d - max(d)); d / sum(d) }
  root <- function(f) exp(uniroot(f, c(-40, 40), tol = 1e-14)$root)
  cm <- if (x == lo) 0 else if (x == hi) NA else root(function(b) sum(su * dn(b)) - x)
  L <- function(a) if (x == lo) 0 else root(function(b) sum(dn(b)[su >= x]) - a); U <- function(a) if (x == hi) NA else root(function(b) sum(dn(b)[su <= x]) - a)
  if (!is.na(cm)) stopifnot(abs(cm - fi$estimate) <= 2e-3 * max(1, cm)); if (x > lo) stopifnot(abs(L(.025) - fi$conf.int[1]) < 3e-4 * max(1, fi$conf.int[1]^2))
  add(nm, "fisherExact", list(m(t)), c(list(p = fi$p.value), if (!is.na(cm)) est("odds_ratio_conditional", cm) else list(), if (x > lo) list(est.odds_ratio_conditional.ci.low = L(.025)) else list(), if (x < hi) list(est.odds_ratio_conditional.ci.high = U(.025)) else list()))
  add(paste(nm, "90"), "fisherExact", list(m(t), list(confLevel = .9)), c(list(p = fi2$p.value), if (x > lo) list(est.odds_ratio_conditional.ci.low = L(.05)) else list()))
  tt <- if (any(t == 0)) t + .5 else t
  o <- OddsRatio(tt, method = "wald", conf.level = .95); 
  # A log-binomial model gives the risk ratio and its log standard error.
  lb <- quiet(summary(glm(tt ~ c(1, 0), family = binomial("log"), start = c(log(tt[2, 1] / sum(tt[2, ])), 0), epsilon = 1e-15))$coefficients[2, 1:2]); rr <- exp(lb[1] + c(0, -1, 1) * qnorm(.975) * lb[2])
  bd <- BinomDiffCI(t[1, 1], sum(t[1, ]), t[2, 1], sum(t[2, ]), method = "wald"); nc <- BinomDiffCI(t[1, 1], sum(t[1, ]), t[2, 1], sum(t[2, ]), method = "score")
  e <- c(est("odds_ratio", o[1], o[2:3]), est("risk_ratio", rr[1], rr[2:3]), list(est.risk_difference.value = bd[1], details.newcombe.low = nc[2], details.newcombe.high = nc[3]))
  if (bd[2] > -1 && bd[3] < 1) e <- c(e, list(est.risk_difference.ci.low = bd[2], est.risk_difference.ci.high = bd[3]))
  add(nm, "riskMeasures", list(m(t)), e)
}
TRC <- list(job = matrix(c(1, 2, 1, 0, 3, 3, 6, 1, 10, 10, 14, 9, 6, 7, 12, 11), 4), hair = unclass(HairEyeColor[, , 2])[, ], r23 = matrix(c(3, 9, 8, 2, 4, 11), 2), r32 = matrix(c(1, 0, 7, 5, 6, 2), 3),
  r25 = matrix(c(8, 1, 5, 3, 2, 9, 0, 4, 6, 6), 2), sparse = matrix(c(2, 0, 1, 0, 3, 0, 1, 0, 4, 0, 0, 2), 3), occ = matrix(c(12, 7, 5, 20, 25, 9, 4, 8, 11), 3), big23 = matrix(c(40, 55, 61, 30, 22, 48), 2),
  same = matrix(c(2, 2, 2, 2, 2, 2, 2, 2, 2), 3), r24 = matrix(c(120, 98, 60, 75, 33, 41, 12, 30), 2))
for (nm in names(TRC)) { t <- TRC[[nm]]
  r <- quiet(chisq.test(t)); add(nm, "chiSquare", list(m(t)), c(list(statistic.value = r$statistic, statistic.df = r$parameter, p = r$p.value, details.adjustedResiduals.0.0 = r$stdres[1, 1], details.likelihoodRatio.statistic = GTest(t)$statistic), est("cramers_v", quiet(CramerV(t)))))
  if (nm != "hair") add(nm, "fisherExact", list(m(t)), list(p = fisher.test(t, workspace = 2e8)$p.value)) } # hair is beyond FEXACT
for (i in 1:12) { t <- matrix(rpois(sample(2:3, 1) * 3, c(1, 4, 8)[1 + i %% 3]), ncol = 3); if (all(rowSums(t) > 0) && all(colSums(t) > 0)) add(paste("rand", i), "fisherExact", list(m(t)), list(p = fisher.test(t, workspace = 2e8)$p.value)) }
r <- chisq.test(c(12, 25, 9, 30)); add("equal", "chiSquareGof", list(v(c(12, 25, 9, 30))), list(statistic.value = r$statistic, p = r$p.value))
r <- chisq.test(c(12, 25, 9), p = c(.2, .5, .3)); add("given", "chiSquareGof", list(v(c(12, 25, 9)), v(c(.2, .5, .3))), list(statistic.value = r$statistic, p = r$p.value))
trend <- list(smokers = list(c(83, 90, 129, 70), c(86, 93, 136, 82), 1:4), dose = list(c(1, 4, 9, 8), c(20, 22, 19, 11), c(0, 1, 5, 10)), two = list(c(3, 9), c(15, 14), 1:2))
for (nm in names(trend)) { a <- trend[[nm]]; r <- prop.trend.test(a[[1]], a[[2]], a[[3]]); ca <- CochranArmitageTest(rbind(a[[1]], a[[2]] - a[[1]]))
  e <- list(details.chiSquare = r$statistic, p = r$p.value); if (nm != "dose") e$p <- ca$p.value
  add(nm, "cochranArmitage", list(v(a[[1]]), v(a[[2]]), v(a[[3]])), e)
  y <- rep(rep(1:0, length(a[[1]])), as.vector(rbind(a[[1]], a[[2]] - a[[1]]))); s <- rep(a[[3]], a[[2]]); lb <- (length(y) - 1) * cor(y, s)^2
  add(nm, "cochranArmitage", list(v(a[[1]]), v(a[[2]]), v(a[[3]])), list(details.linearByLinear.statistic = lb, details.linearByLinear.p = pchisq(lb, 1, lower.tail = FALSE))) }
for (nm in c("tooth", "heavy", "unbalanced")) { p <- pairs2[[nm]]; d <- (mean(p[[1]]) - mean(p[[2]])) / sqrt((var(p[[1]]) + var(p[[2]])) / 2); add(nm, "smdContinuous", g(p), est("smd", d)) }
smdc <- function(a, b) { p <- (a / sum(a))[-1]; q <- (b / sum(b))[-1]; S <- (diag(p, length(p)) - p %o% p + diag(q, length(q)) - q %o% q) / 2; sqrt(drop(t(p - q) %*% solve(S) %*% (p - q))) }
add("three", "smdCategorical", list(v(c(10, 20, 30)), v(c(25, 18, 12))), est("smd", smdc(c(10, 20, 30), c(25, 18, 12))))
add("five", "smdCategorical", list(v(c(10, 2, 30, 7, 5)), v(c(25, 0, 12, 9, 9))), est("smd", smdc(c(10, 2, 30, 7, 5), c(25, 0, 12, 9, 9))))

# ── Paired ─────────────────────────────────────────────────────────────────
prs <- list(sleep = split(sleep$extra, sleep$group), iris = list(iris$Sepal.Length, iris$Petal.Length), cont = { a <- round(rnorm(14, 10, 2), 4); list(a, round(a + rnorm(14, .7), 4)) },
  c49 = { a <- round(rnorm(49), 5); list(a, round(a + rnorm(49, .3), 5)) }, zeros = { a <- sample(1:8, 40, TRUE); list(a, pmax(1, a + sample(-2:1, 40, TRUE))) },
  big = { a <- round(rnorm(200, 50, 9), 1); list(a, round(a + rt(200, 2), 1)) }, n6 = list(c(1.1, 2.2, 3.9, 4.1, 5.8, 6.3), c(.9, 2.5, 3.1, 3.2, 4.4, 6)), n4 = list(c(1, 2, 3, 5), c(2, 4, 3.5, 9)),
  tied5 = list(c(1, 2, 3, 4, 5), c(2, 3, 4, 6, 7)))
for (nm in names(prs)) { x <- as.numeric(prs[[nm]][[1]]); y <- as.numeric(prs[[nm]][[2]]); r <- t.test(x, y, paired = TRUE); d <- x - y; ci <- nct_ci(r$statistic, length(d) - 1) / sqrt(length(d))
  add(nm, "pairedT", list(v(x), v(y)), c(list(statistic.value = r$statistic, p = r$p.value), est("mean_difference", mean(d), r$conf.int), est("cohens_dz", mean(d) / sd(d), if (abs(r$statistic) < 30) ci)))
  d <- settle(x, y); dz <- d[d != 0]; W <- outer(dz, dz, "+") / 2; hl <- median(W[!lower.tri(W)])
  # The rounded difference, not paired = TRUE, so that equal changes tie; tol.root tightened from 1e-4.
  for (cc in c(TRUE, FALSE)) { r <- quiet(wilcox.test(d, conf.int = TRUE, tol.root = 1e-13, correct = cc, exact = if (cc) NULL else FALSE))
    e <- c(list(statistic.value = r$statistic, p = r$p.value), est("hodges_lehmann", hl, if (all(is.finite(r$conf.int))) r$conf.int))
    add(paste(nm, cc), "wilcoxonSignedRank", c(list(v(x), v(y)), list(if (cc) structure(list(), names = character(0)) else list(mode = "asymptotic", continuity = FALSE))), e) }
  if (length(d) <= 60) { r <- wilcoxsign_test(d ~ rep(0, length(d)), distribution = "exact", zero.method = "Wilcoxon"); add(paste(nm, "permutation"), "wilcoxonSignedRank", list(v(x), v(y), list(mode = "exact")), list(details.pExact = pvalue(r))) }
}
for (t in list(matrix(c(794, 150, 86, 570), 2, byrow = TRUE), matrix(c(10, 3, 9, 12), 2, byrow = TRUE), matrix(c(5, 0, 6, 9), 2, byrow = TRUE), matrix(c(5, 4, 4, 9), 2, byrow = TRUE))) {
  b <- t[1, 2]; cc <- t[2, 1]; bt <- binom.test(b, b + cc); n <- sum(t); id <- paste(t(t), collapse = " ")
  for (co in c(TRUE, FALSE)) { r <- mcnemar.test(t, correct = co); add(paste(id, co), "mcnemar", list(m(t), list(variant = if (co) "corrected" else "uncorrected")), list(statistic.value = r$statistic, p = r$p.value)) }
  ci <- bt$conf.int / (1 - bt$conf.int); pd <- BinomDiffCI; se <- sqrt(b + cc - (b - cc)^2 / n) / n
  add(id, "mcnemar", list(m(t), list(variant = "exact")), c(list(p = bt$p.value), est("odds_ratio_paired", b / cc, ci), est("proportion_change", (b - cc) / n, (b - cc) / n + c(-1, 1) * qnorm(.975) * se)))
}
t <- matrix(c(20, 5, 3, 9, 30, 4, 1, 12, 16), 3, byrow = TRUE); r <- mcnemar.test(t); add("bowker", "mcnemar", list(m(t)), list(statistic.value = r$statistic, statistic.df = r$parameter, p = r$p.value))
for (i in 1:3) { M <- matrix(rbinom(20 * (2 + i), 1, .5 + .1 * i), 20); M[, 1] <- rbinom(20, 1, .2); r <- CochranQTest(M); add(i, "cochranQ", list(g(as.data.frame(M))), list(statistic.value = r$statistic, p = r$p.value)) }

wide <- list(
  orange = sapply(split(Orange$circumference, Orange$Tree), identity), reading = { b <- rnorm(15, 50, 8); round(cbind(b, b + rnorm(15, 2, 3), b + rnorm(15, 4, 7), b + rnorm(15, 5, 2)), 2) },
  ordinal = matrix(sample(1:4, 36, TRUE), 12), tiny = round(matrix(rnorm(12), 4) + 1:4, 2), two = cbind(prs$cont[[1]], prs$cont[[2]]), k6 = round(matrix(rnorm(180), 30) + rep(1:6 / 5, each = 30), 3), few = round(matrix(rnorm(20), 4) + 3 * (1:4), 2))
rm_ref <- function(M, grp = NULL) {
  k <- ncol(M); colnames(M) <- paste0("t", 1:k); id <- data.frame(time = factor(1:k)); df <- as.data.frame(M)
  mod <- if (is.null(grp)) lm(as.matrix(df) ~ 1) else lm(as.matrix(df) ~ grp, contrasts = list(grp = "contr.sum"))
  s <- quiet(summary(Anova(mod, idata = id, idesign = ~time, type = 3), multivariate = FALSE)); u <- s$univariate.tests; pa <- s$pval.adjustments; sp <- s$sphericity.tests
  term <- function(i, t) { e <- list(); q <- function(a) paste0("details.effects.", i, ".", a)
    e[[q("F")]] <- u[t, "F value"]; e[[q("ss")]] <- u[t, "Sum Sq"]; e[[q("ssError")]] <- u[t, "Error SS"]; e[[q("p")]] <- u[t, "Pr(>F)"]
    if (k > 2 && !is.null(pa) && t %in% rownames(pa)) { e[[q("pGG")]] <- pa[t, 2]; e[[q("pHF")]] <- pa[t, 4] }; e }
  e <- term(0, "time"); if (!is.null(grp)) e <- c(e, term(1, "grp:time"), term(2, "grp"))
  if (!is.null(pa) && k > 2) { e$details.epsilonGG <- pa["time", 1]; e$details.epsilonHF <- pa["time", 3] }
  if (!is.null(sp) && nrow(sp)) { e$details.mauchly.W <- sp["time", 1]; e$details.mauchly.p <- sp["time", 2] }
  e
}
for (nm in names(wide)) { M <- wide[[nm]]; r <- friedman.test(M); G <- g(as.data.frame(M))
  add(nm, "friedman", list(G), c(list(statistic.value = r$statistic, p = r$p.value), est("kendalls_w", KendallW(t(M), correct = TRUE))))
  if (nrow(M) > ncol(M) - 1) add(nm, "rmAnova", list(G), rm_ref(M)) }
grp <- list(reading = c(rep(1, 6), rep(2, 9)), k6 = rep(1:3, c(8, 9, 13)), two = rep(1:2, c(5, 9)), ordinal = rep(1:2, 6))
for (nm in names(grp)) add(paste(nm, "by group"), "rmAnova", list(g(as.data.frame(wide[[nm]])), list(group = v(grp[[nm]]))), rm_ref(wide[[nm]], factor(grp[[nm]])))
for (te in c("paired_t", "wilcoxon_signed_rank")) { M <- wide$reading; y <- as.vector(M); f <- factor(rep(1:4, each = 15))
  P <- c(); for (a in 1:3) for (b in (a + 1):4) P <- c(P, if (te == "paired_t") t.test(M[, a], M[, b], paired = TRUE)$p.value else quiet(wilcox.test(settle(M[, a], M[, b])))$p.value)
  e <- as.list(p.adjust(P, "holm")); names(e) <- sprintf("details.comparisons.%d.pAdjusted", 0:5)
  add(te, "pairwisePaired", list(g(as.data.frame(M)), list(test = te, adjust = "holm")), e) }

# ── Correlation ────────────────────────────────────────────────────────────
cr <- list(mpg_wt = mtcars[, c("mpg", "wt")], iris = iris[, 1:2], cars = cars, n4 = data.frame(c(1, 2, 3, 4.5), c(2, 1, 4, 3)), n7 = data.frame(round(rnorm(7), 3), round(rnorm(7), 3)),
  n9 = data.frame(1:9, c(2, 1, 4, 3, 6, 5, 9, 7, 8)), n10 = data.frame(round(rnorm(10), 4), round(rnorm(10), 4)), n25 = { a <- round(rnorm(25), 5); data.frame(a, round(a + rnorm(25), 5)) },
  n49 = data.frame(round(rnorm(49), 5), round(rnorm(49), 5)), n60 = { a <- round(rnorm(60), 6); data.frame(a, round(-a + rnorm(60), 6)) }, likert = data.frame(sample(1:5, 90, TRUE), sample(1:4, 90, TRUE)),
  heavy = { a <- round(rt(300, 1), 4); data.frame(a, round(a + rt(300, 1), 4)) }, air = na.omit(airquality[, c("Ozone", "Temp")]))
for (nm in names(cr)) { x <- as.numeric(cr[[nm]][[1]]); y <- as.numeric(cr[[nm]][[2]]); n <- length(x); a <- list(v(x), v(y))
  r <- cor.test(x, y); add(nm, "pearson", a, c(list(statistic.value = r$statistic, p = r$p.value), est("r", r$estimate, r$conf.int)))
  r <- quiet(cor.test(x, y, method = "spearman")); rho <- r$estimate; z <- atanh(rho); se <- sqrt((1 + rho^2 / 2) / (n - 3))
  add(nm, "spearman", a, c(list(details.S = r$statistic, p = r$p.value), est("rho", rho, tanh(z + c(-1, 1) * qnorm(.975) * se))))
  r <- quiet(cor.test(x, y, method = "spearman", exact = FALSE)); add(paste(nm, "t"), "spearman", c(a, list(list(pMethod = "t"))), list(p = r$p.value))
  r <- quiet(cor.test(x, y, method = "kendall")); add(nm, "kendall", a, c(list(statistic.value = r$statistic, p = r$p.value), est("tau", r$estimate)))
  r <- quiet(cor.test(x, y, method = "kendall", exact = FALSE)); add(paste(nm, "z"), "kendall", c(a, list(list(mode = "asymptotic"))), list(statistic.value = r$statistic, p = r$p.value)) }

# ── Agreement ──────────────────────────────────────────────────────────────
kt <- list(two = matrix(c(20, 5, 10, 15), 2, byrow = TRUE), four = matrix(c(5, 8, 1, 2, 4, 1, 3, 5, 3, 5, 9, 13, 11, 13, 23, 33), 4), three = matrix(c(44, 5, 1, 7, 20, 3, 9, 5, 6), 3, byrow = TRUE), gap = matrix(c(12, 0, 3, 0, 0, 0, 2, 1, 15), 3, byrow = TRUE))
for (nm in names(kt)) { t <- kt[[nm]]; k <- nrow(t); long <- cbind(rep(row(t), t), rep(col(t), t)); lv <- 1:k
  for (w in c("none", "linear", "quadratic")) { W <- outer(1:k, 1:k, function(i, j) if (w == "none") 1 * (i == j) else 1 - (abs(i - j) / (k - 1))^(if (w == "linear") 1 else 2))
    ck <- quiet(vcd::Kappa(as.table(t), weights = if (w == "linear") "Equal-Spacing" else "Fleiss-Cohen")); r <- if (w == "none") ck$Unweighted else ck$Weighted
    ir <- if (all(rowSums(t) + colSums(t) > 0)) kappa2(long, weight = c(none = "unweighted", linear = "equal", quadratic = "squared")[[w]]) else NULL
    e <- est("kappa", r[1]); e$est.kappa.se <- r[2]; if (!is.null(ir)) { stopifnot(abs(ir$value - r[1]) < 1e-9); e$statistic.value <- ir$statistic; e$p <- 2 * pnorm(-abs(ir$statistic)) }
    add(paste(nm, w), "cohenKappa", list(m(t), list(weights = w)), e) } }
data(diagnoses, package = "irr"); D <- as.data.frame(lapply(diagnoses, function(z) as.integer(factor(substr(z, 1, 1), levels = 1:5)))); r <- kappam.fleiss(D)
add("diagnoses", "fleissKappa", list(g(D)), c(list(statistic.value = r$statistic, p = 2 * pnorm(-abs(r$statistic))), est("kappa", r$value)))
data(anxiety, package = "irr")
sf <- matrix(c(9, 2, 5, 8, 6, 1, 3, 2, 8, 4, 6, 8, 7, 1, 2, 6, 10, 5, 6, 9, 6, 2, 4, 7), ncol = 4, byrow = TRUE)
rat <- list(shrout = sf, anxiety = as.matrix(anxiety), good = { a <- rnorm(25, 100, 15); round(cbind(a + rnorm(25, 0, 3), a + rnorm(25, 2, 3)), 1) }, poor = round(matrix(rnorm(45), 15), 2), five = { a <- rnorm(12, 5); round(a + matrix(rnorm(60, 0, .7), 12), 2) })
for (nm in names(rat)) { M <- rat[[nm]]; r <- quiet(psych::ICC(M, lmer = FALSE))$results; e <- list()
  # psych computes F's p from a log scale; recompute from F to keep its small values exact.
  for (i in 1:6) e <- c(e, setNames(list(r[i, 2], r[i, 7], r[i, 8], r[i, 3], pf(r[i, 3], r[i, 4], r[i, 5], lower.tail = FALSE)), sprintf("details.forms.%d.%s", i - 1, c("value", "low", "high", "F", "p"))))
  add(nm, "icc", list(g(as.data.frame(M))), e)
  a2 <- irr::icc(M, model = "twoway", type = "agreement"); add(paste(nm, "irr"), "icc", list(g(as.data.frame(M)), list(form = "ICC2")), est("icc2", a2$value, c(a2$lbound, a2$ubound)))
  al <- quiet(psych::alpha(as.data.frame(M), check.keys = FALSE)); f <- 1 - al$total$raw_alpha; n <- nrow(M); k <- ncol(M)
  e <- c(est("alpha", al$total$raw_alpha, 1 - f * qf(c(.975, .025), n - 1, (n - 1) * (k - 1))), est("alpha_standardized", al$total$std.alpha), list(details.items.0.correctedItemTotal = al$item.stats$r.drop[1]))
  if (k > 2) e$details.items.0.alphaIfDeleted <- al$alpha.drop$raw_alpha[1]
  add(nm, "cronbachAlpha", list(g(as.data.frame(M))), e)
  x <- M[, 1]; y <- M[, 2]; d <- x - y; n <- length(d); q <- qt(.975, n - 1); se <- sd(d) * sqrt(1 / n + 1.96^2 / (2 * (n - 1))); tt <- t.test(d); lo <- mean(d) - 1.96 * sd(d); mo <- summary(lm(d ~ I((x + y) / 2)))$coefficients[2, ]
  add(nm, "blandAltman", list(v(x), v(y)), c(est("bias", mean(d), tt$conf.int), est("loa_lower", lo, lo + c(-1, 1) * q * se), list(p = tt$p.value, details.proportionalBias.slope = mo[1], details.proportionalBias.p = mo[4]))) }

# ── Rounding noise in differences ──────────────────────────────────────────
# Each case repeats a few true changes, so most of them tie once noise is gone.
set.seed(20260202)
chg <- function(n, k, base, sd) { a <- round(rnorm(n, base, sd), k); b <- round(a + sample(c(-2, -1, -1, 0, 1, 1, 1, 2, 3, 4), n, TRUE) * 10^-k, k); list(b, a) }
tied <- list(reported = list(c(.3, .4, 1.1, 2.3, 5.1, 7.7, 8.2, 9.9, 3.3, 4.6), c(.2, .3, 1, 2.2, 5, 7.6, 8.3, 9.7, 3, 4.2)), dp1 = chg(30, 1, 7, 2), dp1big = chg(80, 1, 140, 20),
  dp2 = chg(25, 2, 1.1, .3), dp2big = chg(120, 2, 5, 1), offset = chg(40, 1, 1e6, 5), offset2 = chg(35, 2, 250000, 40), tiny = chg(20, 6, 2e-4, 5e-5))
one_sample <- function(nm, x, y, d) {
  dz <- d[d != 0]; W <- outer(dz, dz, "+") / 2; r <- quiet(wilcox.test(d, exact = FALSE, conf.int = TRUE, tol.root = 1e-13)); n <- length(dz)
  add(nm, "wilcoxonSignedRank", list(v(x), v(y)), c(list(statistic.value = r$statistic, p = r$p.value, details.zeroDifferences = sum(d == 0)),
    est("hodges_lehmann", median(W[!lower.tri(W)]), r$conf.int), est("rank_biserial", 4 * r$statistic / (n * (n + 1)) - 1)))
  if (length(d) <= 40) add(paste(nm, "permutation"), "wilcoxonSignedRank", list(v(x), v(y), list(mode = "exact")), list(details.pExact = pvalue(wilcoxsign_test(d ~ rep(0, length(d)), distribution = "exact", zero.method = "Wilcoxon"))))
}
for (nm in names(tied)) { b <- tied[[nm]][[1]]; a <- tied[[nm]][[2]]; one_sample(nm, b, a, settle(b, a))
  # The same data in other units must rank the same way: work out the ties before converting.
  if (nm %in% c("reported", "dp1", "dp1big", "dp2")) { d <- settle(b, a)
    for (u in list(list("lb to kg", function(x) x * .45359237, .45359237), list("mg/dL to mmol/L", function(x) x / 18.0182, 1 / 18.0182), list("F to C", function(x) (x - 32) * 5 / 9, 5 / 9)))
      one_sample(paste(nm, u[[1]]), u[[2]](b), u[[2]](a), d * u[[3]]) } }
# Changes compared between groups: noisy differences go in, properly tied ones are the reference.
for (nm in c("dp1", "dp2", "offset")) { b <- tied[[nm]][[1]]; a <- tied[[nm]][[2]]; h <- seq_len(12); d <- settle(b, a); z <- b - a
  r <- quiet(wilcox.test(d[h], d[-h], exact = FALSE)); add(paste(nm, "changes"), "mannWhitney", list(v(z[h]), v(z[-h])), list(statistic.value = r$statistic, p = r$p.value))
  f <- factor(rep(1:3, length.out = length(d))); r <- kruskal.test(d, f); add(paste(nm, "changes"), "kruskalWallis", list(g(split(z, f))), list(statistic.value = r$statistic, p = r$p.value))
  o <- seq_along(d) %% 7; r <- quiet(cor.test(d, o, method = "spearman", exact = FALSE)); add(paste(nm, "changes"), "spearman", list(v(z), v(o)), c(list(p = r$p.value), est("rho", r$estimate)))
  r <- quiet(cor.test(d, o, method = "kendall", exact = FALSE)); add(paste(nm, "changes"), "kendall", list(v(z), v(o)), c(list(p = r$p.value), est("tau", r$estimate))) }
M <- cbind(tied$dp1[[2]], tied$dp1[[1]], round(tied$dp1[[1]] + sample(0:2, 30, TRUE) / 10, 1))
P <- sapply(list(c(1, 2), c(1, 3), c(2, 3)), function(i) quiet(wilcox.test(settle(M[, i[1]], M[, i[2]]), exact = FALSE))$p.value)
add("tied changes", "pairwisePaired", list(g(as.data.frame(M)), list(test = "wilcoxon_signed_rank", adjust = "holm")), setNames(as.list(p.adjust(P, "holm")), sprintf("details.comparisons.%d.pAdjusted", 0:2)))

# ── Fisher on tables of the size a patient sheet gives ─────────────────────
set.seed(20260303)
# Sizes kept to what R's own network algorithm finishes in a second or so.
sheets <- list(list(c(2, 5), c(100, 400, 1000)), list(c(3, 3), c(100, 300, 600)), list(c(3, 4), c(60, 150, 250)), list(c(2, 8), c(60, 120, 200)), list(c(4, 4), c(40, 60, 90)), list(c(5, 4), c(30, 45, 60)))
# fisher.test can lose a table that ties with the observed one (3x3, n = 600: p off by 8e-5), so 3x3 is enumerated in full.
fisher33 <- function(t) { r <- rowSums(t); k <- colSums(t); L <- lgamma(0:sum(t) + 1); l <- function(x) L[x + 1]; K <- sum(l(c(r, k))) - l(sum(t)); obs <- sum(l(t)); p <- 0
  for (a in 0:min(r[1], k[1])) for (b in 0:min(r[1] - a, k[2])) { e <- r[1] - a - b; if (e > k[3]) next
    q <- expand.grid(d = 0:min(r[2], k[1] - a), f = 0:min(r[2], k[2] - b)); d <- q$d; f <- q$f; i <- r[2] - d - f; ok <- i >= 0 & i <= k[3] - e; d <- d[ok]; f <- f[ok]; i <- i[ok]
    s <- l(a) + l(b) + l(e) + l(d) + l(f) + l(i) + l(k[1] - a - d) + l(k[2] - b - f) + l(k[3] - e - i); p <- p + sum(exp(K - s[s >= obs - 1e-7])) }
  p }
for (k in seq_along(sheets)) for (n in sheets[[k]][[2]]) for (rep in 1:2) { dims <- sheets[[k]][[1]]
  p <- outer(exp(runif(dims[1], 0, 4)), exp(runif(dims[2], 0, 3))); if (rep == 2) p <- p * exp(matrix(rnorm(prod(dims), 0, .5), dims[1]))
  t <- matrix(rmultinom(1, n, p), dims[1]); t <- t[rowSums(t) > 0, colSums(t) > 0, drop = FALSE]
  if (all(dim(t) > 1) && !all(dim(t) == 2)) add(paste("sheet", paste(dims, collapse = "x"), n, rep), "fisherExact", list(m(t)), list(p = if (all(dim(t) == 3)) fisher33(t) else fisher.test(t, workspace = 2e8)$p.value)) }

dir.create(dirname(out), FALSE, TRUE)
write_json(cases, out, auto_unbox = TRUE, digits = NA)
cat(length(cases), "cases\n")
