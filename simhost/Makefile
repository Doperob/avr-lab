# Builds simhost against a simavr source tree (default: ../vendor/simavr, built by setup.sh)
SIMAVR ?= $(abspath ../vendor/simavr)
LIB    := $(firstword $(wildcard $(SIMAVR)/simavr/obj-*/libsimavr.a))
BREW   := $(shell command -v brew >/dev/null 2>&1 && brew --prefix libelf 2>/dev/null)
CFLAGS += -O2 -Wall -Wno-unused-result -I$(SIMAVR)/simavr/sim -I$(SIMAVR)/simavr $(if $(BREW),-I$(BREW)/include -I$(BREW)/include/libelf)
LDLIBS += $(LIB) -lelf -lm -lpthread $(if $(BREW),-L$(BREW)/lib)

simhost: simhost.c $(LIB)
	@test -n "$(LIB)" || (echo "libsimavr.a not found in $(SIMAVR) - run ./setup.sh" && exit 1)
	$(CC) $(CFLAGS) -o $@ simhost.c $(LDLIBS)

clean:
	rm -f simhost
