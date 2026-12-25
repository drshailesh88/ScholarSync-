source(file.path(dirname(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1])), "models-common.R"))
suppressPackageStartupMessages({library(pROC); library(epiR)})
a <- pROC::aSAH; sah <- data.frame(outcome = factor(a$outcome), s100b = a$s100b, ndka = a$ndka, age = a$age, wfns = as.numeric(as.character(a$wfns)))
set.seed(5); sim <- data.frame(d = factor(rbinom(60, 1, .4), 0:1, c("no", "yes"))); sim$low <- round(rnorm(60, 10 - 2 * (sim$d == "yes"), 2), 0); sim$noise <- round(rnorm(60), 1); sim$low[c(4, 17, 30)] <- NA
one <- function(name, d, outcome, marker) {
  d <- na.omit(d[c(outcome, marker)]); y <- d[[outcome]]; x <- d[[marker]]
  r <- roc(y, x, levels = levels(y), direction = "auto", quiet = TRUE); ci <- ci.auc(r, method = "delong"); A <- as.numeric(r$auc)
  m <- length(r$cases); n <- length(r$controls); Q1 <- A / (2 - A); Q2 <- 2 * A^2 / (1 + A)
  hm <- sqrt((A * (1 - A) + (m - 1) * (Q1 - A^2) + (n - 1) * (Q2 - A^2)) / (m * n))
  w <- wilcox.test(r$cases, r$controls, exact = FALSE, correct = FALSE)
  b <- coords(r, "best", best.method = "youden", ret = c("threshold", "sensitivity", "specificity", "ppv", "npv", "tp", "tn", "fp", "fn"), transpose = FALSE)
  all <- coords(r, "all", ret = c("threshold", "sensitivity", "specificity"), transpose = FALSE); all <- all[order(all$sensitivity, -all$specificity), ]
  list(name = name, dataset = as_dataset(d), outcome = outcome, marker = marker, auc = A, se = sqrt(var(r)), low = ci[1], high = ci[3], hm = hm, p = 2 * pnorm(-abs((A - .5) / sqrt(var(r)))),
    direction = r$direction, best = lapply(seq_len(nrow(b)), function(i) as.list(b[i, ])), curve = list(sens = arr(all$sensitivity), spec = arr(all$specificity)))
}
compare <- function(name, d, outcome, markers) {
  d <- na.omit(d[c(outcome, markers)]); rs <- lapply(markers, function(m) roc(d[[outcome]], d[[m]], levels = levels(d[[outcome]]), quiet = TRUE))
  pairs <- combn(length(markers), 2, simplify = FALSE)
  out <- lapply(pairs, function(p) { t <- roc.test(rs[[p[1]]], rs[[p[2]]], method = "delong", paired = TRUE); list(z = t$statistic[[1]], p = t$p.value, low = t$conf.int[1], high = t$conf.int[2]) })
  if (length(rs) < 3) return(list(name = name, dataset = as_dataset(d), outcome = outcome, markers = markers, pairs = out, chi = NULL, chiP = NULL))
  V <- outer(seq_along(rs), seq_along(rs), Vectorize(function(i, j) cov(rs[[i]], rs[[j]]))); L <- cbind(1, -diag(length(rs) - 1)); A <- sapply(rs, function(r) as.numeric(r$auc))
  chi <- drop(t(L %*% A) %*% solve(L %*% V %*% t(L)) %*% (L %*% A))
  list(name = name, dataset = as_dataset(d), outcome = outcome, markers = markers, pairs = out, chi = chi, chiP = pchisq(chi, length(rs) - 1, lower.tail = FALSE))
}
roc_cases <- list(one("aSAH s100b", sah, "outcome", "s100b"), one("aSAH ndka", sah, "outcome", "ndka"), one("aSAH wfns", sah, "outcome", "wfns"), one("lower means disease, ties", sim, "d", "low"), one("noise", sim, "d", "noise"))
comparisons <- list(compare("aSAH pair", sah, "outcome", c("s100b", "ndka")), compare("aSAH three", sah, "outcome", c("s100b", "ndka", "wfns")), compare("opposite directions", sim, "d", c("low", "noise")))

wilson <- function(x, n) prop.test(x, n, correct = FALSE)$conf.int
exact <- function(x, n) binom.test(x, n)$conf.int
diag_case <- function(tp, fp, fn, tn) {
  e <- epi.tests(matrix(c(tp, fn, fp, tn), 2), method = "wilson", conf.level = .95, digits = 4)$detail; g <- function(s) unlist(e[e$statistic == s, 2:4])
  f <- list(sensitivity = c(tp, tp + fn), specificity = c(tn, tn + fp), ppv = c(tp, tp + fp), npv = c(tn, tn + fn), accuracy = c(tp + tn, tp + fp + fn + tn))
  list(table = list(tp = tp, fp = fp, fn = fn, tn = tn), value = lapply(f, function(v) v[1] / v[2]), wilson = lapply(f, function(v) as.numeric(wilson(v[1], v[2]))), exact = lapply(f, function(v) as.numeric(exact(v[1], v[2]))),
    lrPos = arr(g("lr.pos")), lrNeg = arr(g("lr.neg")), dor = arr(g("diag.or")))
}
mc <- function(b, c) { m <- matrix(c(10, c, b, 10), 2); u <- mcnemar.test(m, correct = FALSE); k <- mcnemar.test(m); list(b = b, c = c, chi = u$statistic[[1]], p = u$p.value, chiC = k$statistic[[1]], pC = k$p.value, exact = binom.test(b, b + c)$p.value) }
prop <- unlist(lapply(c(1, 2, 7, 30, 251), function(n) lapply(unique(c(0, 1, n %/% 3, n)), function(x) list(x = x, n = n, wilson = as.numeric(suppressWarnings(wilson(x, n))), exact = as.numeric(exact(x, n)), exact99 = as.numeric(binom.test(x, n, conf.level = .99)$conf.int)))), recursive = FALSE)
write_fixture(list(roc = roc_cases, compare = comparisons, diagnostic = list(diag_case(231, 32, 27, 54), diag_case(9, 3, 4, 40), diag_case(120, 45, 60, 900)), mcnemar = list(mc(12, 5), mc(3, 9), mc(1, 14), mc(150, 86), mc(7, 7)), proportions = prop), "models-roc.json")
