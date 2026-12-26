# Backward selection, cut-offs from the sample and published norms, on random small data sets with rare
# categories, ties, holes, repeated variables and separation. R's own step() and MASS::stepAIC() for the
# AIC; a loop over drop1() for the P value; quantile(), t.test(), wilcox.test(), binom.test(), prop.test().
#   Rscript eval/results-chapter/r-fixtures/selection-random.R [sets, default 60]   (needs MASS, survival, detectseparation)
source(file.path(dirname(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1])), "models-common.R"))
suppressMessages({library(survival); library(MASS); library(detectseparation)})
arg <- commandArgs(TRUE); sets <- if (length(arg)) as.integer(arg[1]) else 60
quiet <- function(x) { said <- character(0)
  v <- withCallingHandlers(x, warning = function(w) { said <<- c(said, conditionMessage(w)); invokeRestart("muffleWarning") }); list(v = v, said = said) }
size <- function(m) sum(!is.na(coef(m)))
ll <- function(m) as.numeric(logLik(m))
aic <- function(m) 2 * size(m) - 2 * ll(m)

# vcov() of a glm uses the weights of the iteration before the last; this uses those of the answer itself.
covariance <- function(m) if (inherits(m, "coxph")) vcov(m) else {
  X <- model.matrix(m)[, !is.na(coef(m)), drop = FALSE]; mu <- fitted(m); solve(crossprod(X * sqrt(mu * (1 - mu)))) }

# What step() and stepAIC() removed, in order, and the AIC after each removal
trail <- function(s) { a <- s$anova; list(out = I(sub("^- ", "", as.character(a$Step[-1]))), aic = I(a$AIC)) }

by_p <- function(fit, all, keep, limit, wald) {
  left <- all; now <- fit; out <- chi <- df <- p <- a <- c()
  refit <- function(v) update(now, reformulate(c("1", v), "."))
  repeat {
    can <- setdiff(left, keep); if (!length(can)) break
    without <- lapply(can, function(v) refit(setdiff(left, v)))
    d <- size(now) - sapply(without, size)
    if (wald) {
      x <- sapply(seq_along(can), function(i) {
        m <- refit(c(setdiff(left, can[i]), can[i])); b <- coef(m); b <- b[!is.na(b)]
        new <- setdiff(names(b), names(coef(without[[i]]))[!is.na(coef(without[[i]]))])
        if (d[i]) sum(b[new] * solve(covariance(m)[new, new, drop = FALSE], b[new])) else 0 })
    } else x <- pmax(0, 2 * (ll(now) - sapply(without, ll)))
    q <- pchisq(x, d, lower.tail = FALSE)
    if (!wald) {                                                               # drop1's own P value
      t <- drop1(now, scope = reformulate(can), test = "Chisq")[-1, ]
      stopifnot(all(d == 0 | abs(q - t[["Pr(>Chi)"]]) < 1e-7))
    }
    i <- if (any(d == 0)) max(which(d == 0)) else which(q >= max(q) - 1e-9)[1]
    if (d[i] > 0 && q[i] <= limit) break
    left <- setdiff(left, can[i]); now <- without[[i]]
    out <- c(out, can[i]); df <- c(df, d[i]); chi <- c(chi, if (d[i]) x[i] else NA); p <- c(p, if (d[i]) q[i] else NA); a <- c(a, aic(now))
  }
  list(limit = limit, test = if (wald) "wald" else "lr", out = arr(as.character(out)), df = arr(as.numeric(df)), chi = arr(as.numeric(chi)),
       p = arr(as.numeric(p)), aic = arr(as.numeric(a)), left = arr(left))
}

models <- list(); s <- 0
while (length(models) < sets) {
  s <- s + 1; set.seed(s); n <- sample(c(25, 40, 70, 120, 250), 1); kind <- if (s %% 2) "logistic" else "cox"
  d <- data.frame(a = round(rnorm(n, 50, 10), sample(0:1, 1)), b = signif(rexp(n) * 10^sample(-2:3, 1), 3), c = rpois(n, 2),
    g = factor(sample(c("p", "q", "r", "u"), n, TRUE, c(.45, .3, .2, .05)), c("p", "q", "r", "u")),
    h = factor(sample(c("n", "y"), n, TRUE), c("n", "y")), k = factor(sample(c("n", "y"), n, TRUE, c(.9, .1)), c("n", "y")))
  extra <- sample(c("none", "none", "copy", "sum", "binary"), 1)              # variables that repeat others
  if (extra == "copy") d$w <- 2 * d$a + 3 else if (extra == "sum") d$w <- d$a + d$c else if (extra == "binary") d$w <- as.numeric(d$h == "y")
  lp <- runif(1, -.08, .08) * (d$a - 50) + runif(1, -.4, .4) * (d$c - 2) + (d$h == "y") * rnorm(1) + (d$g == "q") * rnorm(1) + (d$k == "y") * rnorm(1, 0, 2)
  d$y <- factor(ifelse(runif(n) < plogis(lp - runif(1, 0, 1)), "1", "0"), c("0", "1"))
  d$t <- if (runif(1) < .5) ceiling(rexp(n, exp(lp) / 12)) else signif(rexp(n, exp(lp) / 12), 4); d$e <- factor(rbinom(n, 1, .6), 0:1)
  for (v in c("a", "g", "y", "k")) if (runif(1) < .35) d[[v]][sample(n, max(1, round(n * .04)))] <- NA
  vars <- sample(intersect(c("a", "b", "c", "g", "h", "k", "w"), names(d))); vars <- vars[seq_len(sample(3:length(vars), 1))]
  keep <- if (runif(1) < .4) sample(vars, sample(1:2, 1)) else character(0)
  used <- if (kind == "cox") c("t", "e") else "y"; full <- d[c(vars, used)]; cc <- droplevels(full[complete.cases(full), ])
  if (length(unique(cc[[if (kind == "cox") "e" else "y"]])) < 2) next
  if (any(sapply(vars, function(v) length(unique(cc[[v]])) < 2))) next
  f <- as.formula(paste(if (kind == "cox") "Surv(t, as.numeric(as.character(e))) ~" else "y ~", paste(vars, collapse = " + ")))
  r <- list(seed = s, family = kind, data = as_dataset(full), vars = I(vars), keep = I(keep), n = nrow(cc))
  # Tighter limits break R when a variable repeats others: glm() wanders off, coxph() keeps both copies.
  got <- tryCatch(quiet(if (kind == "cox") coxph(f, cc, eps = 1e-13, toler.chol = 1e-10, iter.max = 100) else glm(f, binomial, cc, control = glm.control(1e-11, 50))), error = function(e) NULL)
  if (is.null(got)) next
  fit <- got$v
  # coxph() warns, or gives NA for a category that nobody at risk differs in at any event
  r$infinite <- if (kind == "cox") any(grepl("infinite|converge|Ran out", got$said)) || size(fit) < qr(model.matrix(f, cc))$rank - 1 else glm(f, binomial, cc, method = "detect_separation")$outcome
  if (!r$infinite) {
    lower <- if (length(keep)) reformulate(keep) else ~1
    r$aic0 <- aic(fit)
    one <- quiet(step(fit, scope = list(lower = lower), direction = "backward", trace = 0))$v
    two <- quiet(stepAIC(fit, scope = list(lower = lower), direction = "backward", trace = 0))$v
    r$step <- trail(one); r$stepAIC <- trail(two); r$final <- arr(attr(terms(one), "term.labels"))
    limit <- sample(c(.05, .1, .2), 1)
    r$p <- list(quiet(by_p(fit, vars, keep, limit, FALSE))$v, quiet(by_p(fit, vars, keep, limit, TRUE))$v)
  }
  models[[length(models) + 1]] <- r
}

samples <- list()
for (s in seq_len(sets)) {
  set.seed(5000 + s); n <- sample(c(2, 3, 5, 8, 13, 30, 49, 50, 120), 1)
  x <- switch(sample(5, 1), round(rnorm(n, 20, 6)), round(rnorm(n, .5, .2), 2), rexp(n) * 10^sample(-3:4, 1), rpois(n, 3), round(rnorm(n, 80, 9), 1) - round(rnorm(n, 78, 9), 1))
  k <- sort(sample(c(-2, -1, 0, 1, 2), sample(1:3, 1)))
  q <- list(median = quantile(x, 1/2), tertiles = quantile(x, 1:2/3), quartiles = quantile(x, 1:3/4), mean_sd = mean(x) + k * sd(x))
  tiny <- 1e-9 * max(abs(x))
  count_in <- function(at, over) arr(tabulate(1 + rowSums(outer(x, at, over)), length(at) + 1))
  r <- list(x = I(x), k = I(k), cuts = lapply(q, function(at) list(at = arr(at), lower = count_in(at, function(v, c) v > c + tiny), upper = count_in(at, function(v, c) v >= c - tiny))))
  norm <- sample(c(signif(mean(x), 2), x[1], signif(median(x) * 1.3 + .01, 2)), 1); r$norm <- norm
  if (sd(x) > 0) { t <- t.test(x, mu = norm); r$t <- arr(c(mean(x) - norm, t$conf.int - norm, t$statistic, t$parameter, t$p.value)) }
  # Rounded, so that 0.3 - 0.2 ties with 0.1
  if (any(x != norm)) { w <- quiet(wilcox.test(round(x - norm, 10)))$v; r$w <- arr(c(w$statistic, w$p.value)) }
  m <- sample(c(1, 5, 12, 40, 300), 1); count <- sample(0:m, 1); p0 <- sample(c(.01, .1, .35, .5, .9), 1)
  b <- binom.test(count, m, p0); z <- quiet(prop.test(count, m, p0, correct = FALSE))$v
  r$prop <- list(count = count, n = m, p0 = p0, exact = arr(c(b$p.value, b$conf.int)), z = arr(c(unname(z$estimate - p0) / sqrt(p0 * (1 - p0) / m), z$p.value, z$conf.int)))
  samples[[s]] <- r
}
write_fixture(list(models = models, samples = samples), "selection-random.json")
