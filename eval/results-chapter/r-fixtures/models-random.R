# Small random data sets with rare categories, empty cells, ties, holes and separation: does the engine
# agree with R on the numbers, and on which models have no finite answer? (needs detectseparation)
source(file.path(dirname(sub("--file=", "", grep("--file=", commandArgs(FALSE), value = TRUE)[1])), "models-common.R"))
suppressMessages({library(survival); library(jsonlite); library(detectseparation)})
as_ds <- function(d) list(columns=lapply(d,function(v) if(is.factor(v)) list(kind=if(nlevels(v)==2)"binary" else "nominal",levels=lapply(levels(v),function(l)list(value=l,label=l))) else list(kind="continuous")), data=lapply(d,function(v) if(is.factor(v)) as.character(v) else v))
prune <- function(f,d,fam){ mf <- model.frame(f,d); X <- model.matrix(f,mf); y <- model.response(mf); q <- qr(X,tol=1e-9); X <- X[,sort(q$pivot[seq_len(q$rank)]),drop=FALSE]; glm(y~X-1,family=fam,control=glm.control(1e-14,200)) }
out <- list(); a <- function(x) I(unname(x))
for (s in c(1:75, 124)) { set.seed(s); n <- sample(c(12,20,35,60),1)
 d <- data.frame(x=round(rnorm(n),sample(0:3,1)), z=signif(rexp(n)*10^sample(-3:5,1),4), g=factor(sample(c("a","b","c"),n,TRUE,c(.6,.3,.1)),c("a","b","c")), h=factor(sample(c("n","y"),n,TRUE),c("n","y")))
 lp <- runif(1,-2,1)+ runif(1,0,3)*d$x + (d$h=="y")*runif(1,-3,3)
 d$y <- factor(ifelse(runif(n)<plogis(lp),"1y","0n"),c("0n","1y")); d$t <- ceiling(rexp(n,exp(lp/3)/5)*sample(c(1,10),1)); d$e <- factor(rbinom(n,1,.6),0:1); d$k <- rpois(n,exp(pmin(lp/2,3)))
 for (v in c("x","g","t")) if (runif(1)<.4) d[[v]][sample(n,2)] <- NA
 if (length(unique(d$y))<2 || length(unique(d$e))<2) next
 form <- sample(c("x + g","x + z + h","g * h","x * h + g","z","g"),1); f <- as.formula(paste("y ~",form)); terms <- attr(terms(f),"term.labels")
 r <- list(seed=s,data=as_ds(d),terms=lapply(strsplit(terms,":"),function(x) I(x)))
 cc <- complete.cases(d[all.vars(f)])
 if(nlevels(droplevels(d$g[cc]))<3 || length(unique(d$x[cc]))<2) next
 m <- suppressWarnings(lm(as.formula(paste("x + 1e-1*as.numeric(z) ~",gsub("x","k",form))),d))
 g <- suppressWarnings(tryCatch(prune(f,d,binomial),error=function(e)NULL))
 if(!is.null(g)) { sep <- tryCatch(glm(f,binomial,d,method="detect_separation")$outcome,error=function(e)NA)
  r$glm <- list(b=a(coef(g)[!is.na(coef(g))]),se=a(summary(g)$coef[,2]),sep=sep,alias=sum(is.na(coef(g)))) }
 fc <- as.formula(paste("Surv(t, as.numeric(e)-1) ~",form)); w <- NULL
 c1 <- withCallingHandlers(tryCatch(coxph(fc,d,control=coxph.control(eps=1e-13,toler.chol=1e-15,iter.max=60)),error=function(e)NULL),warning=function(x){w <<- c(w,conditionMessage(x)); invokeRestart("muffleWarning")})
 if(!is.null(c1)) { ok<-!is.na(coef(c1)); zz <- tryCatch(suppressWarnings(cox.zph(c1)$table[,1]),error=function(e)NULL); r$cox <- list(b=a(coef(c1)[ok]),se=a(sqrt(diag(as.matrix(vcov(c1))))[ok]),inf=any(grepl("infinite|converge|Ran out",w)),zph=if(is.null(zz)) NULL else a(zz),ll=a(c1$loglik)) }
 fk <- as.formula(paste("k ~",form)); p <- suppressWarnings(tryCatch(prune(fk,d,poisson),error=function(e)NULL)); if(!is.null(p)) r$pois <- list(zero=min(fitted(p)) < 1e-8, b=a(coef(p)[!is.na(coef(p))]),se=a(summary(p)$coef[,2]))
 out[[length(out)+1]] <- r }
write_fixture(list(random=out),"models-random.json")
