# Reference values for distributions.ts, from R's own p/q functions.
# Run: Rscript eval/results-chapter/r-fixtures/distributions.R
# ptukey and noncentral t come from 36-digit quadrature (Rmpfr), because R's
# own ptukey keeps only absolute, not relative, accuracy in the tails.
suppressMessages({library(jsonlite); library(Rmpfr)})
out <- "src/lib/results-chapter/stats/__tests__/fixtures/distributions.json"
rows <- list()
add <- function(fn, args, value) if (is.finite(value) && (value == 0 || abs(value) > 1e-300))
  rows[[length(rows) + 1]] <<- list(fn = fn, args = args, value = value)
# R's own quantiles are kept only where R's p function inverts them: qt/qf lose
# digits in places (e.g. qf(.975, 2, 1e5, lower = FALSE) is off by 2e-10 against
# the closed form, which is used here when df1 = 2). R's pt switches to a normal approximation above 4e5 df,
# so pt/qt stop at 1e5 here.
addq <- function(fn, args, value, back, p) if (is.finite(value) && abs(back / p - 1) < 1e-11) add(fn, args, value)
tails <- c(TRUE, FALSE)
P <- c(1e-250, 1e-100, 1e-30, 1e-12, 1e-6, 0.001, 0.025, 0.05, 0.2, 0.4999, 0.5, 0.51, 0.8, 0.95, 0.975, 0.999)
for (x in c(-37, -20, -8.3, -5.7, -5.6, -3, -1.96, -0.7, -0.6, -1e-5, 0, 0.3, 0.674, 0.675, 1, 2.5758, 5.5, 6, 12, 30, 37))
  for (l in tails) add("pnorm", list(x, l), pnorm(x, lower.tail = l))
for (p in P) for (l in tails) add("qnorm", list(p, l), qnorm(p, lower.tail = l))
for (x in c(1e-8, .01, .3, .49999, .5, .9, 1, 1.0001, 1.5, 1.9, 2, 2.1, 3.3, 7, 10.9, 11, 25.5, 170, 1e4, 1e8))
  add("lgamma", list(x), lgamma(x))
for (a in c(.5, 2, 30, 99, 5000)) for (b in c(.5, 1.5, 9, 40, 1e6)) add("lbeta", list(a, b), lbeta(a, b))
DF <- c(0.7, 1, 2, 3.37, 5, 12, 30, 99.5, 1000, 1e5, 1e7)
for (d in DF) {
  if (d <= 1e5) for (x in c(-1e6, -60, -12, -3, -1, -.01, .2, 1, 2, 2.2, 5, 25, 1000)) for (l in tails) add("pt", list(x, d, l), pt(x, d, lower.tail = l))
  if (d <= 1e5) for (p in P[P != 0.5 & (d > 3 | P > 1e-50)]) for (l in tails) { q <- qt(p, d, lower.tail = l); addq("qt", list(p, d, l), q, pt(q, d, lower.tail = l), p) }
  for (r in c(1e-4, .1, .5, .9, 1, 1.1, 2, 5, 30)) for (l in tails) add("pchisq", list(r * d, d, l), pchisq(r * d, d, lower.tail = l))
  for (p in P[P > 1e-40]) for (l in tails) add("qchisq", list(p, d, l), qchisq(p, d, lower.tail = l))
}
for (d1 in c(1, 2, 3, 7.4, 40, 400)) for (d2 in c(1, 2.5, 8, 33, 500, 1e5)) {
  for (x in c(1e-3, .2, .8, 1, 1.3, 3, 10, 80, 5000)) for (l in tails) add("pf", list(x, d1, d2, l), pf(x, d1, d2, lower.tail = l))
  for (p in c(1e-10, .001, .025, .3, .5, .9, .975)) for (l in tails) {
    q <- if (d1 == 2) d2 / 2 * expm1(-2 / d2 * (if (l) log1p(-p) else log(p))) else qf(p, d1, d2, lower.tail = l)
    addq("qf", list(p, d1, d2, l), q, pf(q, d1, d2, lower.tail = l), p) }
}
for (a in c(.5, 1, 4, 22, 900)) for (b in c(.5, 1, 6, 150)) {
  for (x in c(1e-6, .02, .3, .5, .77, .999)) for (l in tails) add("pbeta", list(x, a, b, l), pbeta(x, a, b, lower.tail = l))
  for (p in c(1e-9, .025, .5, .975)) for (l in tails) add("qbeta", list(p, a, b, l), qbeta(p, a, b, lower.tail = l))
}

# Studentized range by high-precision Simpson on the double integral.
prec <- 120
rng <- function(w, k, lower) { # vectorised over nothing; trapezoid, step 1/7
  z <- mpfr((-10 * 7):(10 * 7), prec) / 7 + if (lower) 0 else w / 2
  A <- pnorm(z); B <- pnorm(z - w)
  f <- if (lower) (A - B)^(k - 1) else A^(k - 1) - (A - B)^(k - 1)
  k * sum(dnorm(z) * f) / 7
}
tuk <- function(q, k, d, lower) {
  if (is.infinite(d)) return(asNumeric(rng(mpfr(q, prec), k, lower)))
  a <- mpfr(d, prec) / 2; h <- min(1 / 9, 0.45 / sqrt(2 * d))
  lc <- log(mpfr(2, prec)) + a * log(a) - lgamma(a)
  g <- function(u) { s <- exp(mpfr(u, prec)); exp(lc + 2 * a * mpfr(u, prec) - a * s^2) * rng(q * s, k, lower) }
  u0 <- 0; best <- g(0); for (u in seq(0.5, -14, by = -0.5)) { v <- g(u); if (v > best) { best <- v; u0 <- u } }
  tot <- g(u0); for (dir in c(1, -1)) { i <- 1; repeat { v <- g(u0 + dir * i * h); tot <- tot + v; if (v < tot * 1e-13) break; i <- i + 1 } }
  asNumeric(tot * h)
}
for (c3 in list(c(3.5, 3, 12), c(3.5, 3, 2), c(.4, 4, 9), c(8, 5, 27), c(25, 3, 40), c(3.314, 2, Inf), c(12, 6, Inf), c(5, 10, 150), c(1.1, 8, 60), c(40, 4, 3.6), c(4, 3, 3000), c(30.679380523094267, 9, 2)))
  for (l in tails) add("ptukey", list(c3[1], c3[2], if (is.finite(c3[3])) c3[3] else "Inf", l), tuk(c3[1], c3[2], c3[3], l))
# R's qtukey is wrong by up to 8% at 2 df: qtukey(.01, 2, 2, lower = FALSE) gives
# 13.90, but the exact value is qt(.995, 2) * sqrt(2) = 14.0358. So it is only used
# from 6.5 df up; low df is covered by ptukey above and by the k = 2 identity.
for (d in c(1, 2, 3, 5)) for (p in c(.001, .01, .05, .5)) add("qtukey", list(p, 2, d, FALSE), -qt(p / 2, d) * sqrt(2))
for (k in c(2, 3, 5, 9)) for (d in c(6.5, 20, 200)) for (p in c(.01, .05, .5)) add("qtukey", list(p, k, d, FALSE), qtukey(p, k, d, lower.tail = FALSE))
for (c3 in list(c(2, 10, 1), c(-1, 25, .8), c(5, 60, 2.2), c(3, 3, 0), c(.5, 200, -1.5)))
  add("pnct", list(c3[1], c3[2], c3[3], TRUE), pt(c3[1], c3[2], c3[3]))
dir.create(dirname(out), FALSE, TRUE)
write_json(rows, out, auto_unbox = TRUE, digits = NA)
cat(length(rows), "rows\n")
