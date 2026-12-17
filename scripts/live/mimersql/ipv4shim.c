/* LD_PRELOAD shim for test containers on hosts whose kernel has no IPv6.
 * The Mimer SQL server opens its TCP listener as AF_INET6 (dual stack) and
 * gives up with EAFNOSUPPORT when the kernel has no IPv6. This shim turns
 * AF_INET6 TCP sockets into AF_INET ones and maps addresses both ways
 * (IPv4 addresses are shown to the program as ::ffff:a.b.c.d). Only for the
 * live-test container; Mimer on a normal host needs none of this. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <netinet/in.h>
#include <string.h>
#include <sys/socket.h>

#define MAXFD 65536
static unsigned char mapped[MAXFD];

static int mark(int fd) { if (fd >= 0 && fd < MAXFD) mapped[fd] = 1; return fd; }
static int is_mapped(int fd) { return fd >= 0 && fd < MAXFD && mapped[fd]; }

int socket(int domain, int type, int protocol) {
  static int (*real)(int, int, int);
  if (!real) real = dlsym(RTLD_NEXT, "socket");
  if (domain == AF_INET6) return mark(real(AF_INET, type, protocol));
  int fd = real(domain, type, protocol);
  if (fd >= 0 && fd < MAXFD) mapped[fd] = 0;
  return fd;
}

static socklen_t to4(const struct sockaddr *addr, struct sockaddr_in *out) {
  const struct sockaddr_in6 *in6 = (const struct sockaddr_in6 *)addr;
  memset(out, 0, sizeof *out);
  out->sin_family = AF_INET;
  out->sin_port = in6->sin6_port;
  if (IN6_IS_ADDR_V4MAPPED(&in6->sin6_addr)) memcpy(&out->sin_addr, &in6->sin6_addr.s6_addr[12], 4);
  else if (IN6_IS_ADDR_LOOPBACK(&in6->sin6_addr)) out->sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  else out->sin_addr.s_addr = htonl(INADDR_ANY);
  return sizeof *out;
}

static void to6(struct sockaddr *addr, socklen_t *len) {
  if (!addr || !len || addr->sa_family != AF_INET || *len < sizeof(struct sockaddr_in6)) return;
  struct sockaddr_in in4;
  memcpy(&in4, addr, sizeof in4);
  struct sockaddr_in6 in6;
  memset(&in6, 0, sizeof in6);
  in6.sin6_family = AF_INET6;
  in6.sin6_port = in4.sin_port;
  in6.sin6_addr.s6_addr[10] = 0xff;
  in6.sin6_addr.s6_addr[11] = 0xff;
  memcpy(&in6.sin6_addr.s6_addr[12], &in4.sin_addr, 4);
  memcpy(addr, &in6, sizeof in6);
  *len = sizeof in6;
}

int bind(int fd, const struct sockaddr *addr, socklen_t len) {
  static int (*real)(int, const struct sockaddr *, socklen_t);
  if (!real) real = dlsym(RTLD_NEXT, "bind");
  if (is_mapped(fd) && addr && addr->sa_family == AF_INET6) {
    struct sockaddr_in in4;
    socklen_t l = to4(addr, &in4);
    return real(fd, (struct sockaddr *)&in4, l);
  }
  return real(fd, addr, len);
}

int connect(int fd, const struct sockaddr *addr, socklen_t len) {
  static int (*real)(int, const struct sockaddr *, socklen_t);
  if (!real) real = dlsym(RTLD_NEXT, "connect");
  if (is_mapped(fd) && addr && addr->sa_family == AF_INET6) {
    struct sockaddr_in in4;
    socklen_t l = to4(addr, &in4);
    return real(fd, (struct sockaddr *)&in4, l);
  }
  return real(fd, addr, len);
}

int setsockopt(int fd, int level, int name, const void *value, socklen_t len) {
  static int (*real)(int, int, int, const void *, socklen_t);
  if (!real) real = dlsym(RTLD_NEXT, "setsockopt");
  if (is_mapped(fd) && level == IPPROTO_IPV6) return 0;
  return real(fd, level, name, value, len);
}

int accept(int fd, struct sockaddr *addr, socklen_t *len) {
  static int (*real)(int, struct sockaddr *, socklen_t *);
  if (!real) real = dlsym(RTLD_NEXT, "accept");
  int client = real(fd, addr, len);
  if (client >= 0 && is_mapped(fd)) { mark(client); to6(addr, len); }
  return client;
}

int accept4(int fd, struct sockaddr *addr, socklen_t *len, int flags) {
  static int (*real)(int, struct sockaddr *, socklen_t *, int);
  if (!real) real = dlsym(RTLD_NEXT, "accept4");
  int client = real(fd, addr, len, flags);
  if (client >= 0 && is_mapped(fd)) { mark(client); to6(addr, len); }
  return client;
}

int getsockname(int fd, struct sockaddr *addr, socklen_t *len) {
  static int (*real)(int, struct sockaddr *, socklen_t *);
  if (!real) real = dlsym(RTLD_NEXT, "getsockname");
  int rc = real(fd, addr, len);
  if (rc == 0 && is_mapped(fd)) to6(addr, len);
  return rc;
}

int getpeername(int fd, struct sockaddr *addr, socklen_t *len) {
  static int (*real)(int, struct sockaddr *, socklen_t *);
  if (!real) real = dlsym(RTLD_NEXT, "getpeername");
  int rc = real(fd, addr, len);
  if (rc == 0 && is_mapped(fd)) to6(addr, len);
  return rc;
}
