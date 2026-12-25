package api

import (
	"net"
	"net/http"
	"net/url"
	"strings"
)

// LocalSecurityMiddleware enforces localhost Host binding and same-origin checks on mutating /api/* requests.
func LocalSecurityMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLocalHostHeader(r.Host) {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}

		if strings.HasPrefix(r.URL.Path, "/api/") && isMutatingMethod(r.Method) {
			if sfs := r.Header.Get("Sec-Fetch-Site"); sfs != "" {
				if sfs != "same-origin" && sfs != "same-site" && sfs != "none" {
					http.Error(w, "forbidden cross-site request", http.StatusForbidden)
					return
				}
			}
			if origin := r.Header.Get("Origin"); origin != "" {
				if !isLocalOrigin(origin) {
					http.Error(w, "forbidden origin", http.StatusForbidden)
					return
				}
			}
		}

		next.ServeHTTP(w, r)
	})
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func isLocalHostHeader(host string) bool {
	h := host
	if strings.Contains(host, ":") {
		parsedHost, _, err := net.SplitHostPort(host)
		if err != nil {
			return false
		}
		h = parsedHost
	}
	h = strings.ToLower(strings.TrimSpace(h))
	return h == "localhost" || h == "127.0.0.1"
}

func isLocalOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	return isLocalHostHeader(u.Host)
}
