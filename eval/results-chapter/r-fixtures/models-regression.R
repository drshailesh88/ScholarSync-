source(file.path(dirname(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1])), "models-common.R"))
suppressPackageStartupMessages({library(MASS); library(car); library(lmtest); library(sandwich); library(ResourceSelection); library(logistf)})
tight <- glm.control(epsilon = 1e-15, maxit = 200)
vifs <- function(fit) {
  v <- tryCatch(suppressMessages(vif(fit)), error = function(e) NULL)
  if (is.null(v)) return(NULL)
  if (is.matrix(v)) as.list(setNames(v[, 1], rownames(v))) else as.list(v)
}
bw <- within(MASS::birthwt, {
  race <- factor(race, 1:3, c("white", "black", "other")); smoke <- factor(smoke, 0:1, c("no", "yes"))
  ht <- factor(ht, 0:1, c("no", "yes")); ui <- factor(ui, 0:1, c("no", "yes")); low <- factor(low, 0:1, c("no", "yes"))
})
mt <- within(mtcars, { cyl <- factor(cyl, c(4, 6, 8), c("four", "six", "eight")); am <- factor(am, 0:1, c("auto", "manual")) })
set.seed(11)
ill <- data.frame(year = rep(2015:2024, 6), platelets = round(rnorm(60, 250000, 60000)), creat = round(rlnorm(60, 0, .4), 2))
ill$y <- round(3 + 0.2 * (ill$year - 2015) + ill$platelets * 1e-5 + 2 * ill$creat + rnorm(60), 2)
hole <- bw; set.seed(3); for (v in c("age", "lwt", "race", "smoke", "bwt")) hole[sample(nrow(hole), 9), v] <- NA

# ---- linear -----------------------------------------------------------------
linear_case <- function(name, d, outcome, predictors, extra = list()) {
  f <- reformulate(vapply(predictors, paste, "", collapse = ":"), outcome)
  fit <- do.call(lm, list(f, d, tol = 1e-10)); s <- summary(fit); m <- model.matrix(fit); y <- model.response(model.frame(fit))
  dr <- drop1(fit, test = "F")
  # The overall robust F is unchanged by centring and scaling the predictors, and R keeps more digits that way.
  zs <- scale(m[, -1, drop = FALSE]); zfit <- lm(y ~ zs); zV <- vcovHC(zfit, "HC3")[-1, -1]; k <- ncol(zs)
  hcF <- drop(coef(zfit)[-1] %*% solve(zV) %*% coef(zfit)[-1]) / k
  hc <- coeftest(fit, vcov. = vcovHC(fit, "HC3"))
  c(list(name = name, dataset = as_dataset(d[all.vars(f)]), outcome = outcome, predictors = predictors,
    names = names(coef(fit)), coef = arr(coef(fit)), se = arr(s$coefficients[, 2]), t = arr(s$coefficients[, 3]), p = arr(s$coefficients[, 4]),
    low = arr(confint(fit)[, 1]), high = arr(confint(fit)[, 2]),
    beta = arr((coef(fit) * apply(m, 2, sd) / sd(y))[-1]),
    n = nobs(fit), r2 = s$r.squared, adjR2 = s$adj.r.squared, sigma = s$sigma, f = s$fstatistic[[1]],
    pF = pf(s$fstatistic[[1]], s$fstatistic[[2]], s$fstatistic[[3]], lower.tail = FALSE),
    vif = vifs(fit), drop1 = as.list(setNames(dr[-1, "F value"], rownames(dr)[-1])), drop1p = as.list(setNames(dr[-1, "Pr(>F)"], rownames(dr)[-1])),
    shapiro = list(w = shapiro.test(resid(fit))$statistic[[1]], p = shapiro.test(resid(fit))$p.value),
    bp = list(stat = bptest(fit)$statistic[[1]], p = bptest(fit)$p.value), dw = dwtest(fit)$statistic[[1]],
    cook = max(cooks.distance(fit)), student = max(abs(rstudent(fit))), aic = AIC(fit), bic = BIC(fit), logLik = as.numeric(logLik(fit)),
    hc3 = list(se = arr(hc[, 2]), p = arr(hc[, 4]), f = hcF)), extra)
}
long <- setNames(longley, c("deflator", "gnp", "unemployed", "armed", "population", "year", "employed"))
aq <- setNames(airquality[1:4], c("ozone", "solar", "wind", "temp"))
linear <- list(
  linear_case("mtcars", mt, "mpg", list("wt", "hp", "cyl")),
  linear_case("birthwt", bw, "bwt", list("age", "lwt", "race", "smoke", "ht", "ui")),
  linear_case("birthwt interaction", bw, "bwt", list("age", "race", "smoke", c("race", "smoke"))),
  linear_case("birthwt slope interaction", bw, "bwt", list("lwt", "smoke", c("lwt", "smoke"))),
  linear_case("airquality, missing values", aq, "ozone", list("solar", "wind", "temp")),
  linear_case("birthwt with holes", hole, "bwt", list("age", "lwt", "race", "smoke")),
  linear_case("mixed units", ill, "y", list("year", "platelets", "creat")),
  linear_case("longley", long, "employed", list("deflator", "gnp", "unemployed", "armed", "population", "year"), list(allowOverfit = TRUE)))
al <- transform(mt, wt2 = wt * 2 + hp)

# ---- logistic ---------------------------------------------------------------
# Profile limits to full precision: solve 2(l - l_profile) = qchisq(.95, 1) with offset re-fits.
# (MASS::confint interpolates a spline and is only good to about 4 digits.)
profile_ci <- function(X, y, fit) {
  ll <- function(e) sum(ifelse(y == 1, plogis(e, log.p = TRUE), plogis(e, lower.tail = FALSE, log.p = TRUE)))
  refit <- function(Z, off, b) {
    now <- ll(off + drop(Z %*% b))
    for (i in 1:200) {
      e <- off + drop(Z %*% b); w <- dlogis(e); step <- solve(crossprod(Z * sqrt(w)), crossprod(Z, y - plogis(e)))[, 1]
      k <- 1; while (ll(off + drop(Z %*% (b + k * step))) < now - 1e-12 && k > 1e-10) k <- k / 2
      b <- b + k * step; now <- ll(off + drop(Z %*% b)); if (max(abs(Z %*% step)) < 1e-12) break
    }
    now
  }
  best <- ll(drop(X %*% coef(fit))); q <- qchisq(.95, 1)
  t(sapply(seq_len(ncol(X)), function(j) {
    b <- coef(fit)[j]; s <- sqrt(diag(vcov(fit)))[j]
    g <- function(v) 2 * (best - refit(X[, -j, drop = FALSE], X[, j] * v, coef(fit)[-j])) - q
    lo <- 1; while (g(b - lo * s) < 0) lo <- lo * 1.5
    hi <- 1; while (g(b + hi * s) < 0) hi <- hi * 1.5
    c(uniroot(g, c(b - lo * s, b), tol = 1e-13 * s)$root, uniroot(g, c(b, b + hi * s), tol = 1e-13 * s)$root)
  }))
}
logistic_case <- function(name, d, outcome, predictors, extra = list()) {
  f <- reformulate(vapply(predictors, paste, "", collapse = ":"), outcome)
  fit <- do.call(glm, list(f, binomial, d, control = tight)); s <- summary(fit)$coefficients; y <- fit$y; n <- length(y); mu <- fitted(fit)
  X <- model.matrix(fit); pr <- profile_ci(X, y, fit); dr <- drop1(fit, test = "LRT")
  hl <- hoslem.test(y, mu, g = 10); L0 <- -fit$null.deviance / 2; L1 <- -fit$deviance / 2
  cs <- 1 - exp((2 / n) * (L0 - L1)); mass <- suppressMessages(MASS:::confint.glm(fit))
  roc <- pROC::roc(y, mu, quiet = TRUE, direction = "<")
  c(list(name = name, dataset = as_dataset(d[all.vars(f)]), outcome = outcome, predictors = predictors, names = names(coef(fit)),
    coef = arr(coef(fit)), se = arr(s[, 2]), p = arr(s[, 4]), low = arr(coef(fit) - qnorm(.975) * s[, 2]), high = arr(coef(fit) + qnorm(.975) * s[, 2]),
    profLow = arr(pr[, 1]), profHigh = arr(pr[, 2]), massLow = arr(mass[, 1]), massHigh = arr(mass[, 2]),
    n = n, logLik = L1, lr = fit$null.deviance - fit$deviance, lrP = pchisq(fit$null.deviance - fit$deviance, ncol(X) - 1, lower.tail = FALSE),
    aic = AIC(fit), bic = BIC(fit), coxSnell = cs, nagelkerke = cs / (1 - exp(2 / n * L0)),
    hl = list(stat = hl$statistic[[1]], p = hl$p.value, df = hl$parameter[[1]]), auc = as.numeric(roc$auc), aucSe = sqrt(pROC::var(roc)),
    tp = sum(y == 1 & mu >= .5), tn = sum(y == 0 & mu < .5), vif = vifs(fit),
    drop1 = as.list(setNames(dr[-1, "LRT"], rownames(dr)[-1])), drop1p = as.list(setNames(dr[-1, "Pr(>Chi)"], rownames(dr)[-1]))), extra)
}
inf <- within(infert, { case <- factor(case, 0:1, c("control", "case")); education <- factor(education); spontaneous <- factor(spontaneous); induced <- factor(induced) })
sah <- pROC::aSAH; sah <- data.frame(outcome = factor(sah$outcome), gender = factor(sah$gender), age = sah$age, s100b = sah$s100b, ndka = sah$ndka)
set.seed(8); near <- data.frame(x = round(rnorm(40), 2), g = factor(rep(c("a", "b"), 20)))
near$y <- factor(ifelse(near$x * 4 + rlogis(40) > 0, "yes", "no"), c("no", "yes"))
near$g[near$y == "yes"] <- "b"; near$g[which(near$y == "yes")[1]] <- "a"
logistic <- list(
  logistic_case("birthwt", bw, "low", list("age", "lwt", "race", "smoke", "ht", "ui")),
  logistic_case("birthwt interaction", bw, "low", list("lwt", "smoke", c("lwt", "smoke"))),
  logistic_case("infert", inf, "case", list("age", "spontaneous", "induced")),
  logistic_case("aSAH", sah, "outcome", list("gender", "age", "s100b", "ndka")),
  logistic_case("near separation, n = 40", near, "y", list("x", "g")),
  logistic_case("birthwt with holes", hole, "low", list("age", "lwt", "race", "smoke")))

# ---- Firth ------------------------------------------------------------------
firth_case <- function(name, d, outcome, predictors, extra = list()) {
  f <- reformulate(unlist(predictors), outcome)
  dd <- d; dd[[outcome]] <- as.integer(d[[outcome]]) - 1L
  fit <- logistf(f, dd, control = logistf.control(maxit = 20000, maxstep = 1, lconv = 1e-14, gconv = 1e-13, xconv = 1e-13),
                 plcontrol = logistpl.control(maxit = 20000, maxstep = 1, lconv = 1e-13, xconv = 1e-13))
  # logistf's own profile search stops early, so solve for the limits and tests directly
  X <- model.matrix(f, dd); y <- dd[[outcome]]
  pen <- function(b) { eta <- drop(X %*% b); w <- dlogis(eta); sum(y * plogis(eta, log.p = TRUE) + (1 - y) * plogis(eta, lower.tail = FALSE, log.p = TRUE)) + determinant(crossprod(X * sqrt(w)))$modulus[[1]] / 2 }
  score <- function(b) { eta <- drop(X %*% b); p <- plogis(eta); w <- p * (1 - p); I <- crossprod(X * sqrt(w)); h <- rowSums((X %*% solve(I)) * X) * w; list(u = drop(crossprod(X, y - p + h * (.5 - p))), I = I) }
  solve_free <- function(b, free) { for (k in 1:5000) { s <- score(b); st <- solve(s$I[free, free, drop = FALSE], s$u[free]); m <- max(abs(st)); if (m > 2) st <- st * 2 / m; b[free] <- b[free] + st; if (max(abs(st)) < 1e-13) break }; b }
  p <- ncol(X); bh <- solve_free(coef(fit), seq_len(p)); best <- pen(bh); se <- sqrt(diag(solve(score(bh)$I)))
  prof <- function(j, v) { b <- bh; b[j] <- v; pen(solve_free(b, setdiff(seq_len(p), j))) }
  ci <- t(sapply(seq_len(p), function(j) { g <- function(v) 2 * (best - prof(j, v)) - qchisq(.95, 1)
    a <- 1; while (g(bh[j] - a * se[j]) < 0) a <- a * 1.5; z <- 1; while (g(bh[j] + z * se[j]) < 0) z <- z * 1.5
    c(uniroot(g, c(bh[j] - a * se[j], bh[j]), tol = 1e-12)$root, uniroot(g, c(bh[j], bh[j] + z * se[j]), tol = 1e-12)$root) }))
  chi <- sapply(seq_len(p), function(j) 2 * (best - prof(j, 0)))
  br <- suppressWarnings(glm(f, binomial, dd, method = brglm2::brglmFit, type = "AS_mean", control = list(epsilon = 1e-12, maxit = 10000)))
  c(list(name = name, dataset = as_dataset(d[all.vars(f)]), outcome = outcome, predictors = predictors, names = names(coef(fit)),
    brglmSe = arr(summary(br)$coefficients[, 2]),
    coef = arr(bh), se = arr(se), low = arr(ci[, 1]), high = arr(ci[, 2]), p = arr(pchisq(chi, 1, lower.tail = FALSE)),
    logistf = list(coef = arr(coef(fit)), low = arr(fit$ci.lower), high = arr(fit$ci.upper), p = arr(fit$prob),
      loglik = arr(fit$loglik), lr = 2 * diff(range(fit$loglik)))), extra)
}
data(sex2); sx <- as.data.frame(lapply(sex2, function(v) if (all(v %in% 0:1)) factor(v, 0:1, c("no", "yes")) else v))
sep <- data.frame(y = factor(rep(c("no", "yes"), c(24, 12)), c("no", "yes")), drug = factor(c(rep(c("a", "b"), 12), rep("b", 12))), age = c(41:64, 50:61))
full <- data.frame(y = factor(rep(c("no", "yes"), each = 15), c("no", "yes")), score = c(seq(1, 4, length.out = 15), seq(4.5, 8, length.out = 15)), age = rep(c(40, 55, 61), 10))
firth <- list(
  firth_case("sex2", sx, "case", list("age", "oc", "vic", "vicl", "vis", "dia")),
  firth_case("quasi-complete separation", sep, "y", list("drug", "age")),
  firth_case("complete separation", full, "y", list("score", "age")),
  firth_case("birthwt", bw, "low", list("age", "lwt", "race", "smoke", "ht", "ui")))
separated <- list(list(name = "quasi", dataset = as_dataset(sep), outcome = "y", predictors = list("drug", "age"), kind = "quasi-complete"),
                  list(name = "complete", dataset = as_dataset(full), outcome = "y", predictors = list("score", "age"), kind = "complete"))

# ---- counts -----------------------------------------------------------------
wb <- warpbreaks; ins <- data.frame(claims = Insurance$Claims, holders = Insurance$Holders, district = Insurance$District, car = factor(as.character(Insurance$Group), levels(Insurance$Group)), age = factor(as.character(Insurance$Age), levels(Insurance$Age)))
levels(ins$car) <- c("small", "medium", "large", "xlarge"); levels(ins$age) <- c("under25", "a25", "a30", "over35"); levels(ins$district) <- paste0("d", 1:4)
qu <- setNames(quine, c("eth", "sex", "age", "lrn", "days"))
count_case <- function(name, d, outcome, predictors, exposure = NULL, nb = FALSE) {
  f <- reformulate(c(vapply(predictors, paste, "", collapse = ":"), if (!is.null(exposure)) sprintf("offset(log(%s))", exposure)), outcome)
  fit <- if (nb) { g <- glm.nb(f, d, control = glm.control(1e-15, 500)); th <- g$theta
    for (i in 1:60) { g <- glm(f, negative.binomial(th), d, control = tight); th <- as.numeric(theta.ml(g$y, fitted(g), limit = 200, eps = 1e-14)) }; g }
  else do.call(glm, list(f, poisson, d, control = tight))
  s <- if (nb) summary(fit, dispersion = 1)$coefficients else summary(fit)$coefficients
  ll <- if (nb) sum(dnbinom(fit$y, size = th, mu = fitted(fit), log = TRUE)) else as.numeric(logLik(fit))
  terms <- attr(terms(fit), "term.labels"); lrt <- NULL
  if (!nb) { dr <- drop1(fit, test = "LRT"); lrt <- as.list(setNames(dr[-1, "LRT"], rownames(dr)[-1])) }
  thse <- if (nb) attr(theta.ml(fit$y, fitted(fit), limit = 200, eps = 1e-14), "SE") else NULL
  list(name = name, dataset = as_dataset(d[all.vars(f)]), outcome = outcome, predictors = predictors, exposure = exposure, names = names(coef(fit)),
    coef = arr(coef(fit)), se = arr(s[, 2]), p = arr(2 * pnorm(-abs(coef(fit) / s[, 2]))), logLik = ll, deviance = if (nb) NULL else deviance(fit),
    dispersion = if (nb) NULL else sum(residuals(fit, "pearson")^2) / df.residual(fit), drop1 = lrt, theta = if (nb) th else NULL, thetaSe = if (nb) as.numeric(thse) else NULL)
}
poisson_cases <- list(count_case("warpbreaks", wb, "breaks", list("wool", "tension", c("wool", "tension"))),
  count_case("insurance with offset", ins, "claims", list("district", "car", "age"), "holders"))
nb_cases <- list(count_case("quine", qu, "days", list("eth", "sex", "age", "lrn"), nb = TRUE), count_case("warpbreaks", wb, "breaks", list("wool", "tension"), nb = TRUE))
risk_case <- function(name, d, outcome, predictors) {
  f <- reformulate(unlist(predictors), outcome); dd <- d; dd[[outcome]] <- as.integer(d[[outcome]]) - 1L
  fit <- glm(f, poisson, dd, control = tight); V <- sandwich(fit); se <- sqrt(diag(V)); b <- coef(fit)
  list(name = name, dataset = as_dataset(d[all.vars(f)]), outcome = outcome, predictors = predictors, names = names(b), coef = arr(b), se = arr(se),
    p = arr(2 * pnorm(-abs(b / se))), wald = drop(b[-1] %*% solve(V[-1, -1]) %*% b[-1]))
}
risk_cases <- list(risk_case("birthwt", bw, "low", list("age", "lwt", "race", "smoke", "ht", "ui")), risk_case("infert", inf, "case", list("age", "spontaneous", "induced")))
write_fixture(list(linear = linear, logistic = logistic, firth = firth, separated = separated, poisson = poisson_cases, negativeBinomial = nb_cases, riskRatio = risk_cases,
  aliased = list(dataset = as_dataset(al[c("mpg", "wt", "hp", "wt2")]), outcome = "mpg", predictors = list("wt", "hp", "wt2"), coef = arr(coef(lm(mpg ~ wt + hp + wt2, al))[1:3]))), "models-regression.json")
