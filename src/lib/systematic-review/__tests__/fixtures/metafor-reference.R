# Writes metafor-reference.json, the reference values used by
# ../meta-analysis-metafor.test.ts.
#
#   Rscript metafor-reference.R metafor-reference.json
#
# Datasets are published meta-analyses from the R package metadat.
suppressMessages({library(metafor); library(metadat); library(jsonlite)})
out <- commandArgs(trailingOnly = TRUE)[1]
num <- as.numeric
precise <- list(threshold = 1e-12, maxiter = 10000)

random <- function(yi, vi, method) {
  ctl <- if (method == "REML") precise else list()
  wald <- rma(yi, vi, method = method, control = ctl)
  # Knapp-Hartung interval that is never narrower than the Wald standard error
  hksj <- rma(yi, vi, method = method, test = "adhoc", control = ctl)
  pi <- predict(wald, pi.type = "Riley") # t distribution with k - 2 df
  list(est = num(wald$beta), se = wald$se, lo = wald$ci.lb, hi = wald$ci.ub, p = wald$pval,
       tau2 = wald$tau2, hksjLo = hksj$ci.lb, hksjHi = hksj$ci.ub, hksjP = hksj$pval,
       piLo = pi$pi.lb, piHi = pi$pi.ub)
}

fit <- function(d) {
  d <- d[!is.na(d$yi), ] # one trial in dat.yusuf1985 (Snow) has no group sizes
  yi <- num(d$yi); vi <- num(d$vi)
  fe <- rma(yi, vi, method = "FE")
  egger <- regtest(yi, vi = vi, model = "lm", predictor = "sei")
  coefs <- coef(summary(egger$fit))
  tf <- function(m) { t <- trimfill(rma(yi, vi, method = m)); list(k0 = t$k0, est = num(t$beta), se = t$se) }
  list(yi = yi, vi = vi,
       fixed = list(est = num(fe$beta), se = fe$se, p = fe$pval, Q = fe$QE, Qp = fe$QEp, I2 = fe$I2),
       DL = random(yi, vi, "DL"), REML = random(yi, vi, "REML"),
       egger = list(b = num(coefs[2, 1]), se = num(coefs[2, 2]), p = num(egger$pval)),
       beggTau = num(suppressWarnings(ranktest(yi, vi))$tau),
       trimfill = list(fixed = tf("FE"), random = tf("DL")))
}

b <- dat.bcg
y <- dat.yusuf1985; y <- y[y$table == "6", ]
d <- list(
  bcg_RR = escalc("RR", ai = tpos, bi = tneg, ci = cpos, di = cneg, data = b),
  bcg_RD = escalc("RD", ai = tpos, bi = tneg, ci = cpos, di = cneg, data = b),
  nielweise2007_OR = escalc("OR", ai = ai, n1i = n1i, ci = ci, n2i = n2i, data = dat.nielweise2007),
  yusuf1985_OR = escalc("OR", ai = ai, n1i = n1i, ci = ci, n2i = n2i, data = y),
  li2007_OR = escalc("OR", ai = ai, n1i = n1i, ci = ci, n2i = n2i, data = dat.li2007),
  hackshaw1998 = dat.hackshaw1998,
  raudenbush1985 = dat.raudenbush1985,
  normand1999_MD = escalc("MD", m1i = m1i, sd1i = sd1i, n1i = n1i, m2i = m2i, sd2i = sd2i,
                          n2i = n2i, data = dat.normand1999),
  molloy2014 = escalc("ZCOR", ri = ri, ni = ni, data = dat.molloy2014)
)
res <- list(fits = lapply(d, fit))

# Log risk ratios where some arms have no events
n <- dat.nielweise2007
zero <- escalc("RR", ai = ai, n1i = n1i, ci = ci, n2i = n2i, data = n)
res$zeroCells <- data.frame(a = n$ai, n1 = n$n1i, c = n$ci, n2 = n$n2i,
                            yi = num(zero$yi), vi = num(zero$vi))

# BCG trials: meta-regression on latitude, and subgroups by allocation method
bcg <- d$bcg_RR
meta <- function(method) {
  m <- rma(yi, vi, mods = ~ ablat, data = bcg, method = method)
  list(tau2 = m$tau2, beta = num(m$beta), se = m$se, QE = m$QE, QEp = m$QEp, QM = m$QM)
}
between <- function(method) {
  g <- lapply(split(bcg, bcg$alloc), function(x) rma(yi, vi, data = x, method = method))
  q <- rma(sapply(g, function(x) num(x$beta)), sapply(g, function(x) x$se^2), method = "FE")
  list(Q = q$QE, p = q$QEp)
}
res$bcgModerators <- list(latitude = b$ablat, allocation = b$alloc,
                          regression = list(fixed = meta("FE"), random = meta("DL")),
                          subgroups = list(fixed = between("FE"), random = between("DL")))

g <- expand.grid(x = c(0.01, 0.5, 3.75, 20, 80), df = c(1, 2, 7, 40))
res$chiSquared <- data.frame(g, p = pchisq(g$x, g$df, lower.tail = FALSE))
g <- expand.grid(p = c(0.9, 0.975, 0.995), df = 1:12)
res$tQuantile <- data.frame(g, t = qt(g$p, g$df))

res$versions <- list(R = R.version.string, metafor = as.character(packageVersion("metafor")),
                     metadat = as.character(packageVersion("metadat")))
writeLines(toJSON(res, digits = 12, auto_unbox = TRUE), out)
