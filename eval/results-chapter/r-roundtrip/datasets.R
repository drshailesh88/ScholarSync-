# Writes the test datasets in data/ from R's own packages, plus three made ones
# for the designs the packages do not cover. Run from this folder: Rscript datasets.R
suppressPackageStartupMessages({ library(survival); library(MASS); library(pROC); library(nlme); library(psych) })
put <- function(d, name) write.csv(d, file.path("data", paste0(name, ".csv")), row.names = FALSE, na = "")
set.seed(2024)
hole <- function(x, k) { x[sample(length(x), k)] <- NA; x }

b <- birthwt; b$lwt <- hole(b$lwt, 7); b$smoke <- hole(b$smoke, 3); put(b, "birthwt")          # logistic, linear, Poisson
l <- lung[, c("time", "status", "age", "sex", "ph.ecog", "ph.karno", "wt.loss")]
names(l) <- gsub("[.]", "_", names(l)); l$status <- l$status - 1; put(l, "lung")                # survival
v <- veteran; v$prior <- v$prior / 10; put(v, "veteran")                                        # four cell types, tied times
a <- aSAH; a$gos6 <- NULL; a$ndka <- hole(a$ndka, 5); put(a, "asah")                            # ROC and diagnostic
o <- as.data.frame(Orthodont); w <- reshape(o, idvar = c("Subject", "Sex"), timevar = "age", direction = "wide")
names(w) <- tolower(gsub("distance.", "mm", names(w), fixed = TRUE)); w$subject <- NULL; put(w, "orthodont")
w$mm12[c(3, 9, 20)] <- NA; w$mm14[c(5, 9, 25)] <- NA; w$mm10[14] <- NA; put(w, "orthodont_gaps") # mixed model
an <- anorexia; names(an) <- tolower(names(an)); put(an, "anorexia")                            # before and after, three groups
f <- bfi[1:300, c("A1", "A2", "A3", "A4", "A5")]; f$A1 <- 7 - f$A1; names(f) <- tolower(names(f)); put(f, "agreeableness")
put(data.frame(wright = c(494,395,516,434,476,557,413,442,650,433,417,656,267,478,178,423,427),
               mini = c(512,430,520,428,500,600,364,380,658,445,432,626,260,477,259,350,451)), "pefr") # Bland and Altman 1986
put(data.frame(j1 = c(9,6,8,7,10,6), j2 = c(2,1,4,1,5,2), j3 = c(5,3,6,2,6,4), j4 = c(8,2,8,6,9,7)), "shrout_fleiss")
m <- mtcars; m <- m[, c("mpg", "cyl", "disp", "hp", "wt", "am", "gear")]; put(m, "mtcars")       # small, sparse tables
p <- PlantGrowth; put(p, "plantgrowth")
put(infert[, c("education", "age", "parity", "induced", "case", "spontaneous")], "infert")

# Three raters grading 80 scans none < mild < severe
true <- sample(1:3, 80, TRUE, c(.5, .3, .2)); g <- c("None", "Mild", "Severe")
read1 <- function(err) g[ifelse(runif(80) < err, sample(1:3, 80, TRUE), true)]
s <- data.frame(reader_a = read1(.15), reader_b = read1(.25), reader_c = read1(.3)); s$reader_b[c(4, 40)] <- NA; put(s, "scans")
# Pain (0-10) and nausea (yes/no) at three visits in two arms of a small trial, with ties
n <- 44; arm <- rep(c("Placebo", "Drug"), each = n / 2); drug <- arm == "Drug"
base <- pmin(10, pmax(0, round(rnorm(n, 7, 1.4))))
day1 <- pmin(10, pmax(0, base - rbinom(n, 4, ifelse(drug, .6, .35))))
day7 <- pmin(10, pmax(0, day1 - rbinom(n, 4, ifelse(drug, .6, .25)))); day7[c(7, 30)] <- NA
yn <- function(p) ifelse(runif(n) < p, "Yes", "No")
put(data.frame(arm, base, day1, day7, n0 = yn(.7), n1 = yn(ifelse(drug, .3, .6)), n7 = yn(ifelse(drug, .1, .45)),
               stay = round(rexp(n, ifelse(drug, .3, .2)) + 1, 1),
               admitted = as.character(as.Date("2024-01-01") + sample(200, n)), crp = round(exp(rnorm(n, 2.5, .9)), 1),
               grade = sample(c("I", "II", "III"), n, TRUE)), "trial")
