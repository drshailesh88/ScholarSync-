source(file.path(dirname(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1])), "models-common.R"))
suppressPackageStartupMessages({library(survival); library(coin)})
tight <- coxph.control(eps = 1e-14, toler.chol = 1e-15, iter.max = 100, outer.max = 50)
lu <- data.frame(time = lung$time, status = factor(lung$status, 1:2, c("alive", "dead")), sex = factor(lung$sex, 1:2, c("male", "female")), age = lung$age, ecog = lung$ph.ecog, wt = lung$wt.loss,
  ps = factor(lung$ph.ecog, 0:3, c("p0", "p1", "p2", "p3")))
vet <- data.frame(time = veteran$time, status = veteran$status, celltype = veteran$celltype, karno = veteran$karno, age = veteran$age, trt = factor(veteran$trt, 1:2, c("standard", "test")))
ova <- data.frame(futime = ovarian$futime, fustat = ovarian$fustat, rx = factor(ovarian$rx, 1:2, c("a", "b")), age = ovarian$age)
pb <- with(pbc, data.frame(time = time, dead = as.numeric(status == 2), age = age, edema = edema, lbili = round(log(bili), 6), albumin = albumin, stage = factor(stage, 1:4, paste0("s", 1:4)), platelet = platelet))
set.seed(21); ties <- data.frame(time = rpois(70, 4) + 1, event = rbinom(70, 1, .65), grade = factor(sample(1:4, 70, TRUE), 1:4, c("g1", "g2", "g3", "g4")), x = round(rnorm(70), 1))
small <- data.frame(time = c(3, 5, 5, 8, 11, 11, 14, 20, 21, 25, 30, 30), event = c(1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1), arm = factor(rep(c("a", "b"), 6)))

km_case <- function(name, d, time, event, group = NULL, at) {
  ev <- if (is.factor(d[[event]])) as.integer(d[[event]]) - 1 else d[[event]]
  D <- data.frame(t = d[[time]], e = ev, g = if (is.null(group)) factor("all") else d[[group]])
  out <- lapply(c("log-log", "log", "plain"), function(ct) lapply(levels(droplevels(D$g)), function(l) {
    f <- survfit(Surv(t, e) ~ 1, D[D$g == l, ], conf.type = ct); m <- survival:::survmean(f, 1, "individual")$matrix
    q <- quantile(f, c(.25, .75)); a <- at[at <= max(f$time)]; s <- summary(f, times = a)
    rv <- survfit(Surv(t, 1 - e) ~ 1, D[D$g == l, ], conf.type = ct); rvm <- survival:::survmean(rv, 1, "individual")$matrix
    list(level = l, time = arr(f$time), nRisk = arr(f$n.risk), nEvent = arr(f$n.event), surv = arr(f$surv), se = arr(ifelse(f$surv == 0, 0, f$surv * f$std.err)), low = arr(f$lower), high = arr(f$upper),
      median = m[[7]], medianLow = m[[8]], medianHigh = m[[9]], mean = m[[5]], meanSe = m[[6]], followUp = rvm[[7]],
      at = arr(a), atSurv = arr(s$surv), atSe = arr(s$std.err), atLow = arr(s$lower), atHigh = arr(s$upper), atRisk = arr(s$n.risk))
  }))
  list(name = name, dataset = as_dataset(d[c(time, event, group)]), time = time, event = event, group = group, at = arr(at), "loglog" = out[[1]], log = out[[2]], plain = out[[3]])
}
km <- list(km_case("lung", lu, "time", "status", at = c(100, 365, 730)), km_case("lung by sex", lu, "time", "status", "sex", c(180, 365, 800, 1500)), km_case("veteran by cell type", vet, "time", "status", "celltype", c(30, 90)),
  km_case("ovarian, median not reached", ova, "futime", "fustat", "rx", c(365)), km_case("heavy ties", ties, "time", "event", "grade", c(3, 6)), km_case("tiny", small, "time", "event", "arm", c(5, 11, 30)))

rank_case <- function(name, d, time, event, group, trend = FALSE) {
  ev <- if (is.factor(d[[event]])) as.integer(d[[event]]) - 1 else d[[event]]
  D <- na.omit(data.frame(t = d[[time]], e = ev, g = d[[group]])); D$g <- droplevels(D$g)
  l <- survdiff(Surv(t, e) ~ g, D); p <- survdiff(Surv(t, e) ~ g, D, rho = 1)
  # Weighted log-rank written out from the definition, for weights survdiff does not have.
  weighted <- function(w) { k <- nlevels(D$g); u <- numeric(k); V <- matrix(0, k, k)
    for (t in sort(unique(D$t[D$e == 1]))) { r <- D$t >= t; n <- sum(r); d <- sum(D$t == t & D$e == 1); ni <- tapply(r, D$g, sum); di <- tapply(D$t == t & D$e == 1, D$g, sum); W <- w(n)
      u <- u + W * (di - ni * d / n); if (n > 1) V <- V + W^2 * d * (n - d) / (n - 1) * (diag(ni / n) - outer(ni, ni) / n^2) }
    drop(u[-1] %*% solve(V[-1, -1]) %*% u[-1]) }
  k <- nlevels(D$g)
  cx <- coxph(Surv(t, e) ~ g, D, ties = "exact")
  out <- list(name = name, dataset = as_dataset(d[c(time, event, group)]), time = time, event = event, group = group, chi = l$chisq, p = pchisq(l$chisq, k - 1, lower.tail = FALSE), obs = arr(l$obs), exp = arr(l$exp),
    peto = p$chisq, breslow = weighted(identity), tarone = weighted(sqrt), exactScore = summary(cx)$sctest[[1]])
  # coin's Gehan-Breslow statistic uses a permutation variance, so it is only a rough cross-check.
  out$coinGehan <- if (k == 2) as.numeric(statistic(logrank_test(Surv(t, e) ~ g, D, type = "Gehan-Breslow")))^2 else NULL
  # The trend test is the score test of an exact-ties Cox model on the group score.
  if (trend) { D$s <- as.integer(D$g); out$trend <- summary(coxph(Surv(t, e) ~ s, D, ties = "exact"))$sctest[[1]] }
  out
}
ranks <- list(rank_case("lung by sex", lu, "time", "status", "sex"), rank_case("veteran by cell type", vet, "time", "status", "celltype"), rank_case("lung by ECOG", lu, "time", "status", "ps", TRUE),
  rank_case("heavy ties", ties, "time", "event", "grade", TRUE), rank_case("tiny", small, "time", "event", "arm"), rank_case("pbc by stage", pb, "time", "dead", "stage", TRUE))
ranks[[3]]$dataset$columns$ps$kind <- "ordinal"; ranks[[4]]$dataset$columns$grade$kind <- "ordinal"; ranks[[6]]$dataset$columns$stage$kind <- "ordinal"

cox_case <- function(name, d, time, event, predictors, ties = "efron") {
  dd <- d; if (is.factor(dd[[event]])) dd[[event]] <- as.integer(dd[[event]]) - 1
  f <- as.formula(sprintf("Surv(%s, %s) ~ %s", time, event, paste(vapply(predictors, paste, "", collapse = ":"), collapse = " + ")))
  dd <- na.omit(dd[all.vars(f)])
  fit <- do.call(coxph, list(f, dd, ties = ties, control = tight, x = TRUE)); s <- summary(fit); z <- cox.zph(fit); zr <- cox.zph(fit, "rank"); dr <- drop1(fit, test = "Chisq")
  cc <- concordance(fit)
  list(name = paste0(name, ", ", ties), dataset = as_dataset(d[all.vars(f)]), time = time, event = event, predictors = predictors, ties = ties, names = names(coef(fit)), n = fit$n, events = fit$nevent,
    coef = arr(coef(fit)), se = arr(s$coefficients[, 3]), p = arr(s$coefficients[, 5]), low = arr(s$conf.int[, 3]), high = arr(s$conf.int[, 4]), loglik = arr(fit$loglik),
    lr = s$logtest[[1]], wald = drop(coef(fit) %*% solve(vcov(fit)) %*% coef(fit)), score = s$sctest[[1]], lrP = s$logtest[[3]], scoreP = s$sctest[[3]],
    c = cc$concordance, cSe = sqrt(cc$var), zph = arr(z$table[, 1]), zphP = arr(z$table[, 3]), zphRank = arr(zr$table[, 1]), drop1 = as.list(setNames(dr[-1, "LRT"], rownames(dr)[-1])))
}
cox <- c(lapply(c("efron", "breslow"), function(t) cox_case("lung", lu, "time", "status", list("age", "sex", "ecog", "wt"), t)),
  list(cox_case("veteran", vet, "time", "status", list("trt", "celltype", "karno", "age"))), lapply(c("efron", "breslow"), function(t) cox_case("pbc", pb, "time", "dead", list("age", "edema", "lbili", "albumin", "stage", "platelet"), t)),
  lapply(c("efron", "breslow"), function(t) cox_case("heavy ties", ties, "time", "event", list("grade", "x"), t)), list(cox_case("ovarian", ova, "futime", "fustat", list("age", "rx"))), list(cox_case("veteran interaction", vet, "time", "status", list("trt", "karno", c("trt", "karno")))))
write_fixture(list(km = km, ranks = ranks, cox = cox), "models-survival.json")
