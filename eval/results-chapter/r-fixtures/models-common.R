# Shared helpers for the model fixtures. Each script writes one JSON file that
# vitest reads, so the tests themselves never need R.
#   Rscript eval/results-chapter/r-fixtures/models-regression.R   (and -survival, -roc, -mixed)
# Extra packages: jsonlite car lmtest sandwich logistf ResourceSelection pROC epiR lmerTest emmeans coin brglm2
suppressPackageStartupMessages(library(jsonlite))
here <- dirname(normalizePath(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1])))
extra <- Sys.getenv("R_EXTRA_LIB"); if (nzchar(extra)) .libPaths(c(extra, .libPaths()))

# Columns as the engine sees them: factors become labelled levels, numbers stay numbers.
as_dataset <- function(d) {
  columns <- lapply(d, function(v) {
    if (is.factor(v)) list(kind = if (nlevels(v) == 2) "binary" else if (is.ordered(v)) "ordinal" else "nominal",
                           levels = lapply(levels(v), function(l) list(value = l, label = l)))
    else list(kind = "continuous")
  })
  data <- lapply(d, function(v) if (is.factor(v)) as.character(v) else as.numeric(v))
  list(columns = columns, data = data)
}
cols <- function(m) lapply(seq_len(ncol(m)), function(j) unname(m[, j]))
write_fixture <- function(x, file) {
  write(toJSON(x, digits = NA, auto_unbox = TRUE, na = "null", null = "null"), file.path(here, file))
  cat(file, round(file.size(file.path(here, file)) / 1024), "KB\n")
}
arr <- function(x) I(unname(as.vector(x)))
