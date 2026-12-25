# Writes netmeta-reference.json, the reference values used by
# ../network-meta-analysis-netmeta.test.ts.
#
#   Rscript netmeta-reference.R netmeta-reference.json
#
# Networks are the published examples bundled with the R package netmeta; every
# one includes trials with three or more arms. DerSimonian-Laird tau2 (netmeta's
# default), back-calculation for direct against indirect evidence.
suppressMessages({library(netmeta); library(jsonlite)})
out <- commandArgs(trailingOnly = TRUE)[1]
data(Senn2013); data(smokingcessation); data(Linde2015); data(parkinson); data(Woods2010)

nets <- list(
  Senn2013 = netmeta(TE, seTE, treat1, treat2, studlab, data = Senn2013, sm = "MD"),
  smokingcessation = netmeta(pairwise(list(treat1, treat2, treat3),
    event = list(event1, event2, event3), n = list(n1, n2, n3),
    data = smokingcessation, sm = "OR")),
  Linde2015 = netmeta(pairwise(list(treatment1, treatment2, treatment3),
    event = list(resp1, resp2, resp3), n = list(n1, n2, n3),
    studlab = id, data = Linde2015, sm = "OR")),
  parkinson = netmeta(pairwise(list(Treatment1, Treatment2, Treatment3),
    n = list(n1, n2, n3), mean = list(y1, y2, y3), sd = list(sd1, sd2, sd3),
    studlab = Study, data = parkinson, sm = "MD")),
  Woods2010 = netmeta(pairwise(treatment, event = r, n = N, studlab = author,
    data = Woods2010, sm = "OR"))
)

model <- function(n, which) {
  tr <- n$trts
  ns <- netsplit(n)
  s <- ns[c(paste0("direct.", which), paste0("indirect.", which), paste0("compare.", which))]
  keep <- !is.na(s[[3]]$p)
  list(
    tau2 = if (which == "random") n$tau2 else 0,
    TE = unname(n[[paste0("TE.", which)]][tr, tr]),
    seTE = unname(n[[paste0("seTE.", which)]][tr, tr]),
    pscore = as.list(netrank(n, small.values = "undesirable")[[paste0("ranking.", which)]]),
    split = data.frame(comparison = s[[3]]$comparison, direct = s[[1]]$TE,
                       indirect = s[[2]]$TE, p = s[[3]]$p)[keep, ]
  )
}

res <- lapply(nets, function(n) {
  a <- table(n$studlab)
  list(
    data = data.frame(studyId = as.character(n$studlab), treatment1 = as.character(n$treat1),
                      treatment2 = as.character(n$treat2), effect = n$TE, se = n$seTE),
    treatments = as.character(n$trts), trials = n$k, multiArmTrials = sum(a > 1),
    Q = n$Q, df = n$df.Q,
    Qhet = n$Q.heterogeneity, dfHet = n$df.Q.heterogeneity, pHet = n$pval.Q.heterogeneity,
    Qinc = n$Q.inconsistency, dfInc = n$df.Q.inconsistency, pInc = n$pval.Q.inconsistency,
    fixed = model(n, "common"), random = model(n, "random")
  )
})
res$versions <- list(R = R.version.string, netmeta = as.character(packageVersion("netmeta")))
writeLines(toJSON(res, digits = 10, auto_unbox = TRUE, na = "null"), out)
for (x in names(nets)) cat(x, nets[[x]]$k, "trials,", sum(table(nets[[x]]$studlab) > 1),
                           "multi-arm, tau2", nets[[x]]$tau2, "\n")
