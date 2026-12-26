# Tests for trend across 3 to 8 ordered groups, on random data with ties, tiny groups, empty cells and unequal spreads.
#   Proportions: prop.trend.test(); the exact P from coin::independence_test().  Ordered categories: coin::lbl_test().
#   Means: the linear term of lm() with contr.poly(); without equal variances the HC2 covariance of sandwich.
#   Ranks: DescTools::JonckheereTerpstraTest() (exact, no ties) and PMCMRplus::jonckheereTest() (ties).
#   Rscript eval/results-chapter/r-fixtures/trend-random.R [sets, default 60]
suppressMessages({library(jsonlite); library(coin); library(sandwich)})
here <- dirname(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1]))
arg <- commandArgs(TRUE); sets <- if (length(arg)) as.integer(arg[1]) else 60
out <- if (length(arg) > 1) arg[2] else file.path(here, "trend-random.json")
quiet <- function(x) suppressWarnings(suppressMessages(x))
of <- function(v, group) unname(split(v, group))

# J is a sum of independent Mann-Whitney counts: each group against all before it
exact_jt <- function(n, J) {
  chance <- 1
  for (i in 2:length(n)) {
    m <- sum(n[1:(i - 1)]); u <- dwilcox(0:(m * n[i]), m, n[i]); new <- numeric(length(chance) + length(u) - 1)
    for (j in seq_along(u)) { at <- j - 1 + seq_along(chance); new[at] <- new[at] + chance * u[j] }
    chance <- new
  }
  J <- round(J); min(1, 2 * min(sum(chance[1:(J + 1)]), sum(chance[(J + 1):length(chance)])))
}

one <- function(seed) {
  set.seed(seed)
  k <- sample(3:8, 1); small <- runif(1) < 0.5
  n <- if (small) sample(1:7, k, TRUE) else sample(4:60, k, TRUE)
  s <- if (runif(1) < 0.3) sort(sample(1:(k + 3), k)) else 1:k      # a group left out leaves a gap in the scores
  slope <- sample(c(0, 0.15, -0.3, 0.6), 1)
  g <- rep(1:k, n); group <- factor(g)
  r <- list(seed = seed, n = I(n), scores = I(s))

  # Proportions, often with a group in which nobody, or everybody, has the event
  p <- plogis(rnorm(1, -1) + slope * (1:k - k / 2)); if (runif(1) < 0.4) p[sample(k, 1)] <- sample(0:1, 1)
  x <- rbinom(k, n, p); r$events <- I(x)
  if (sum(x) > 0 && sum(x) < sum(n)) {
    t <- quiet(prop.trend.test(x, n, s))
    r$share <- list(chi = unname(t$statistic), p = t$p.value)
    y <- unlist(lapply(1:k, function(i) rep(1:0, c(x[i], n[i] - x[i]))))
    if (sum(n) <= 150) {
      d <- data.frame(score = as.integer(s[g]), y = factor(y))
      r$share$exact <- as.numeric(pvalue(independence_test(score ~ y, data = d, distribution = exact(algorithm = "shift"))))
    }
  }

  # Ordered categories, some empty in some groups
  cats <- sample(3:5, 1)
  z <- pmin(cats, pmax(1, round(1 + (cats - 1) / 2 + slope * (g - k / 2) + rnorm(length(g), 0, cats / 4))))
  t <- table(factor(z, 1:cats), group); t <- t[rowSums(t) > 0, , drop = FALSE]; r$table <- lapply(1:nrow(t), function(i) I(unname(t[i, ])))
  r$rows <- I(as.integer(rownames(t)))
  if (nrow(t) > 1) {
    m <- as.table(unclass(t)); names(dimnames(m)) <- c("z", "g")
    l <- independence_test(z ~ g, data = data.frame(z = z, g = s[g]), teststat = "quadratic")
    if (identical(as.numeric(s), as.numeric(1:k)) && identical(r$rows, I(1:cats)))
      stopifnot(abs(statistic(lbl_test(m))^2 - statistic(l)) < 1e-9 * max(1, statistic(l)))
    # pvalue() takes this tail from one, which leaves few digits of a very small P
    stopifnot(abs(pvalue(l) - pchisq(as.numeric(statistic(l)), 1, lower.tail = FALSE)) < 1e-14)
    r$category <- list(chi = as.numeric(statistic(l)), p = pchisq(as.numeric(statistic(l)), 1, lower.tail = FALSE), r = cor(z, s[g]))
  }

  # Measurements: normal, unequal spread, skewed, or rounded so that many are tied
  kind <- sample(c("normal", "spread", "skewed", "ties"), 1); r$kind <- kind
  v <- slope * g + switch(kind, normal = rnorm(length(g), 50, 2), spread = rnorm(length(g), 0, g), skewed = exp(rnorm(length(g))), ties = rnorm(length(g), 5, 1))
  v <- if (kind == "ties") round(v) else signif(v, 9)
  r$x <- lapply(of(v, group), I)
  means <- tapply(v, group, mean); c0 <- s - mean(s)
  if (sum(n) > k && summary(lm(v ~ group))$sigma > 1e-9) {
    contrasts(group) <- contr.poly(k, scores = s)
    f <- lm(v ~ group); at <- summary(f)$coefficients[2, ]; size <- sqrt(sum(c0^2)); ci <- confint(f)[2, ]
    stopifnot(all.equal(unname(at[1]) / size, sum(c0 * means) / size^2))
    r$mean <- list(slope = at[[1]] / size, se = at[[2]] / size, t = at[[3]], p = at[[4]], df = f$df.residual, low = ci[[1]] / size, high = ci[[2]] / size)
  }
  if (all(n > 1) && all(tapply(v, group, var) > 0)) {
    f <- lm(v ~ 0 + factor(g)); V <- vcovHC(f, type = "HC2"); w <- c0 / sum(c0^2)
    b <- sum(w * coef(f)); se <- sqrt(as.numeric(t(w) %*% V %*% w)); a <- w^2 * diag(V); df <- se^4 / sum(a^2 / (n - 1))
    r$welch <- list(slope = b, se = se, t = b / se, p = 2 * pt(-abs(b / se), df), df = df, low = b - qt(0.975, df) * se, high = b + qt(0.975, df) * se)
  }
  if (length(unique(v)) > 1) {
    j <- quiet(PMCMRplus::jonckheereTest(v, factor(g, ordered = TRUE), alternative = "two.sided", continuity = FALSE))
    tied <- anyDuplicated(v) > 0
    r$rank <- list(z = unname(j$statistic), p = j$p.value, tau = cor(v, g, method = "kendall"), J = unname(j$estimate))
    if (!tied && length(v) <= 100) {
      r$rank$exact <- exact_jt(n, r$rank$J)
      # DescTools may go above 1, and takes the upper tail from one
      stopifnot(abs(min(1, quiet(DescTools::JonckheereTerpstraTest(v, factor(g, ordered = TRUE), alternative = "two.sided"))$p.value) - r$rank$exact) < 1e-12)
    }
  }
  r
}
write(toJSON(list(R = R.version.string, sets = lapply(seq_len(sets), one)), digits = I(15), auto_unbox = TRUE), out)
