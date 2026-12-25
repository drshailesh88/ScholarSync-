source(file.path(dirname(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1])), "models-common.R"))
suppressPackageStartupMessages({library(lmerTest); library(emmeans); library(nlme)})
# lmer's optimiser stops at about 5 digits, and lmerTest differentiates numerically. So: polish theta to
# the stationary point of lmer's own deviance function, then hand the polished fit to lmerTest.
fit_lmer <- function(f, d, reml) {
  dev <- lme4::lmer(f, d, REML = reml, devFunOnly = TRUE)
  g <- function(t) numDeriv::grad(dev, t, method.args = list(r = 6))
  start <- lme4::getME(suppressMessages(lme4::lmer(f, d, REML = reml)), "theta")
  if (start > 1e-4) start <- uniroot(g, start * c(.9, 1.1), tol = 1e-15, extendInt = "yes")$root else start <- 0
  dev(start)
  lf <- lme4::lFormula(f, d, REML = reml)
  m <- lme4::mkMerMod(environment(dev), list(par = start, fval = dev(start), conv = 0, message = NULL), lf$reTrms, lf$fr)
  suppressWarnings(as(m, "lmerModLmerTest")) -> x
  suppressWarnings(lmerTest:::as_lmerModLT(m, dev))
}
subject_factor <- function(d, id) { d[[id]] <- factor(as.character(d[[id]])); d }
mixed_case <- function(name, d, outcome, subject, fixed, reml = TRUE) {
  rhs <- paste(vapply(fixed, paste, "", collapse = ":"), collapse = " + "); f <- as.formula(sprintf("%s ~ %s + (1 | %s)", outcome, rhs, subject))
  m <- fit_lmer(f, d, reml); s <- summary(m)$coefficients; an <- anova(m, type = 3); vc <- as.data.frame(VarCorr(m))
  # nlme fits the same model by a different algorithm: an independent check on the estimates.
  l <- lme(as.formula(paste(outcome, "~", rhs)), na.omit(d[c(outcome, subject, unique(unlist(fixed)))]), as.formula(paste("~ 1 |", subject)), method = if (reml) "REML" else "ML", control = lmeControl(msTol = 1e-12, tolerance = 1e-12, returnObject = TRUE))
  ds <- as_dataset(d[c(subject, outcome, unique(unlist(fixed)))]); ds$columns[[subject]] <- list(kind = "id")
  list(name = name, dataset = ds, outcome = outcome, subject = subject, fixed = fixed, method = if (reml) "REML" else "ML", names = rownames(s),
    coef = arr(s[, 1]), se = arr(s[, 2]), df = arr(s[, 3]), p = arr(s[, 5]), low = arr(s[, 1] - qt(.975, s[, 3]) * s[, 2]), high = arr(s[, 1] + qt(.975, s[, 3]) * s[, 2]),
    between = vc$vcov[1], residual = vc$vcov[2], dev = if (reml) lme4::REMLcrit(m) else -2 * as.numeric(logLik(m)),
    terms = arr(rownames(an)), f = arr(an[, "F value"]), numDf = arr(an$NumDF), denDf = arr(an$DenDF), pF = arr(an[, "Pr(>F)"]),
    nlmeCoef = arr(fixef(l)), nlmeSe = arr(sqrt(diag(vcov(l)))))
}
sl <- setNames(as.data.frame(lme4::sleepstudy), c("reaction", "days", "subj")); sl <- subject_factor(sl, "subj")
or <- with(as.data.frame(Orthodont), data.frame(distance, age, subj = factor(as.character(Subject)), sex = Sex))
cw <- with(as.data.frame(ChickWeight), data.frame(weight, week = Time / 7, subj = factor(as.character(Chick)), diet = factor(paste0("d", Diet))))
set.seed(42); k <- 24
wide <- data.frame(arm = factor(rep(c("control", "drug", "both"), each = 8), c("control", "drug", "both")), age = round(rnorm(k, 50, 9)))
b <- rnorm(k, 0, 6); eff <- c(control = 0, drug = 4, both = 7)[as.character(wide$arm)]
wide$m0 <- round(140 + b + rnorm(k, 0, 5)); wide$m3 <- round(138 + b - eff + rnorm(k, 0, 5)); wide$m6 <- round(135 + b - 1.6 * eff + rnorm(k, 0, 5))
wide$m6[c(3, 9, 10, 20)] <- NA; wide$m3[c(9, 15)] <- NA
long <- reshape(cbind(wide, id = seq_len(k)), direction = "long", varying = c("m0", "m3", "m6"), v.names = "sbp", timevar = "visit", times = c("m0", "m3", "m6"), idvar = "id")
long$visit <- factor(long$visit, c("m0", "m3", "m6")); long <- subject_factor(long, "id")
set.seed(4); flat <- data.frame(id = factor(rep(1:12, each = 3)), t = factor(rep(c("a", "b", "c"), 12)), y = round(rnorm(36, 10, 2), 1)); flat$y <- round(flat$y - ave(flat$y, flat$id) * .8 + 8, 1)

m <- fit_lmer(sbp ~ arm + visit + arm:visit + (1 | id), long, TRUE)
em <- emmeans(m, ~ arm * visit, lmer.df = "satterthwaite", data = long); cells <- as.data.frame(em)
within <- as.data.frame(contrast(emmeans(m, ~ visit | arm, lmer.df = "satterthwaite", data = long), "trt.vs.ctrl1", adjust = "none"))
between <- as.data.frame(contrast(emmeans(m, ~ arm | visit, lmer.df = "satterthwaite", data = long), "revpairwise", adjust = "none"))
wds <- as_dataset(wide)
write_fixture(list(mixed = list(
    mixed_case("sleepstudy", sl, "reaction", "subj", list("days")), mixed_case("sleepstudy ML", sl, "reaction", "subj", list("days"), FALSE),
    mixed_case("Orthodont", or, "distance", "subj", list("age", "sex", c("sex", "age"))), mixed_case("ChickWeight, unbalanced", cw, "weight", "subj", list("diet", "week", c("diet", "week"))),
    mixed_case("trial with missed visits", long, "sbp", "id", list("arm", "visit", c("arm", "visit"))), mixed_case("trial with covariate", long, "sbp", "id", list("arm", "visit", "age", c("arm", "visit"))),
    mixed_case("trial with missed visits ML", long, "sbp", "id", list("arm", "visit", c("arm", "visit")), FALSE)),
  boundary = mixed_case("no variation between patients", flat, "y", "id", list("t")),
  wide = list(dataset = wds, measures = c("m0", "m3", "m6"), group = "arm",
    cells = lapply(seq_len(nrow(cells)), function(i) list(arm = as.character(cells$arm[i]), visit = as.character(cells$visit[i]), mean = cells$emmean[i], se = cells$SE[i], df = cells$df[i], low = cells$lower.CL[i])),
    within = lapply(seq_len(nrow(within)), function(i) list(arm = as.character(within$arm[i]), contrast = as.character(within$contrast[i]), est = within$estimate[i], se = within$SE[i], df = within$df[i], p = within$p.value[i])),
    between = lapply(seq_len(nrow(between)), function(i) list(visit = as.character(between$visit[i]), contrast = as.character(between$contrast[i]), est = between$estimate[i], se = between$SE[i], df = between$df[i], p = between$p.value[i])))), "models-mixed.json")
