// Refract oracle runner for Go regexp (protocol: oracle/protocol.md).
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"regexp/syntax"
	"runtime"
	"time"
	"unicode/utf8"
)

type request struct {
	ID      int64    `json:"id"`
	Pattern string   `json:"pattern"`
	Op      string   `json:"op"`
	Inputs  []string `json:"inputs"`
	Mode    string   `json:"mode"`
}

// A match in code points: the whole match, then each group (nil: it took no part).
type match struct {
	Span   *[2]int   `json:"span"`
	Groups []*[2]int `json:"groups"`
	Raw    string    `json:"raw"`
}

type response struct {
	ID      int64  `json:"id"`
	OK      bool   `json:"ok"`
	Error   string `json:"error,omitempty"`
	Results []bool  `json:"results"`
	Times   []int64 `json:"times,omitempty"`
	Matches []match `json:"matches,omitempty"`
	Engine  string `json:"engine,omitempty"`
	Version string `json:"version,omitempty"`
}

func handle(req request) response {
	if req.Op == "version" {
		return response{ID: req.ID, OK: true, Engine: "go-regexp", Version: runtime.Version(), Results: []bool{}}
	}
	if _, err := regexp.Compile(req.Pattern); err != nil {
		return response{ID: req.ID, OK: false, Error: err.Error()}
	}
	src := req.Pattern
	hasMode := req.Op == "time" || req.Op == "match"
	full := req.Op == "full" || (hasMode && req.Mode == "full")
	start := req.Op == "match" && req.Mode == "start"
	if full || start {
		// Wrap the parsed tree's canonical form, not the raw text: an unterminated \Q would
		// otherwise swallow the wrapper. \A and \z are haystack edges whatever the flags.
		tree, err := syntax.Parse(req.Pattern, syntax.Perl)
		if err != nil {
			return response{ID: req.ID, OK: false, Error: err.Error()}
		}
		src = `\A(?:` + tree.String() + `)`
		if full {
			src += `\z`
		}
	}
	rx, err := regexp.Compile(src)
	if err != nil {
		return response{ID: req.ID, OK: false, Error: "wrapped: " + err.Error()}
	}
	if req.Op == "time" {
		times := []int64{}
		for _, s := range req.Inputs {
			t0 := time.Now()
			rx.MatchString(s)
			times = append(times, time.Since(t0).Nanoseconds())
		}
		return response{ID: req.ID, OK: true, Results: []bool{}, Times: times}
	}
	if req.Op == "match" {
		matches := []match{}
		for _, s := range req.Inputs {
			matches = append(matches, find(rx, s))
		}
		return response{ID: req.ID, OK: true, Results: []bool{}, Matches: matches}
	}
	results := []bool{}
	if req.Op != "compile" {
		for _, s := range req.Inputs {
			results = append(results, rx.MatchString(s))
		}
	}
	return response{ID: req.ID, OK: true, Results: results}
}

func find(rx *regexp.Regexp, s string) match {
	loc := rx.FindStringSubmatchIndex(s)
	raw := "nil"
	if loc != nil {
		raw = fmt.Sprint(loc)
	}
	m := match{Groups: []*[2]int{}, Raw: fmt.Sprintf("regexp.MustCompile(%q).FindStringSubmatchIndex(%q)\n→ %s", rx, s, raw)}
	for i := 0; i < len(loc); i += 2 {
		var span *[2]int
		if loc[i] >= 0 {
			// Go counts bytes.
			span = &[2]int{utf8.RuneCountInString(s[:loc[i]]), utf8.RuneCountInString(s[:loc[i+1]])}
		}
		if i == 0 {
			m.Span = span
		} else {
			m.Groups = append(m.Groups, span)
		}
	}
	return m
}

func main() {
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 1<<20), 1<<26)
	out := bufio.NewWriter(os.Stdout)
	enc := json.NewEncoder(out)
	for in.Scan() {
		line := in.Bytes()
		if len(line) == 0 {
			continue
		}
		var req request
		var resp response
		if err := json.Unmarshal(line, &req); err != nil {
			resp = response{ID: -1, OK: false, Error: "runner: " + err.Error()}
		} else {
			resp = handle(req)
		}
		enc.Encode(resp)
		out.Flush()
	}
}
