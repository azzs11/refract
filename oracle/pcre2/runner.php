<?php
// Refract oracle runner for PCRE2, through PHP's preg_match (protocol: oracle/protocol.md).
// Patterns are read with the modifier `u`: UTF-8 text and Unicode character classes.

// PHP gives up after a number of steps. The harness has a time limit instead.
ini_set('pcre.backtrack_limit', '4294967295');
ini_set('pcre.recursion_limit', '4294967295');

/** Settings that PCRE2 accepts only at the very start of a pattern. */
const SETTINGS = '/^(?:\(\*(?:UTF|UCP|CR|LF|CRLF|ANY|ANYCRLF|NUL|BSR_ANYCRLF|BSR_UNICODE|NOTEMPTY|NOTEMPTY_ATSTART|NO_AUTO_POSSESS|NO_DOTSTAR_ANCHOR|NO_JIT|NO_START_OPT|LIMIT_[A-Z]+=\d+)\))+/';

class Rejected extends Exception {}

/** The pattern between delimiters: a control character that does not occur in it. */
function delimited(string $pattern): string {
    foreach ([1, 2, 3, 4, 5, 6, 7, 8, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23] as $c) {
        if (!str_contains($pattern, chr($c))) return chr($c) . $pattern . chr($c) . 'u';
    }
    throw new Exception('no character is left for a delimiter');
}

/** Why the engine rejects this expression, or null. */
function rejection(string $regex): ?string {
    error_clear_last();
    $r = @preg_match($regex, '');
    $e = error_get_last();
    return $r === false && $e !== null ? preg_replace('/^preg_match\(\): (Compilation failed: )?/', '', $e['message']) : null;
}

/** The expression for an operation. It is wrapped only once it is known to be valid alone. */
function expression(string $pattern, string $mode): string {
    $alone = delimited($pattern);
    if (($why = rejection($alone)) !== null) throw new Rejected($why);
    if ($mode === 'search') return $alone;
    $settings = preg_match(SETTINGS, $pattern, $m) ? $m[0] : '';
    $body = substr($pattern, strlen($settings));
    $end = $mode === 'full' ? '\z' : '';
    // `\E` ends a `\Q` that was left open. The line break ends a comment (modifier x); it is
    // tried second, because without x it would be part of the pattern.
    foreach (["\\E)$end", "\n)$end"] as $close) {
        $regex = delimited($settings . '\A(?:' . $body . $close);
        if (rejection($regex) === null) return $regex;
    }
    throw new Exception('the pattern cannot be wrapped');
}

/** One match: false or the groups; null if the engine ran out of stack. */
function run(string $regex, string $input): array|false|null {
    $r = @preg_match($regex, $input, $m, PREG_OFFSET_CAPTURE | PREG_UNMATCHED_AS_NULL);
    if ($r !== false) return $r ? $m : false;
    if (preg_last_error() === PREG_JIT_STACKLIMIT_ERROR) return null;
    throw new Exception(preg_last_error_msg());
}

/** As run(). Where compiled code runs out of stack, the interpreter answers, which needs none. */
function answer(string $regex, string $input): array|false {
    return run($regex, $input)
        ?? run($regex[0] . '(*NO_JIT)' . substr($regex, 1), $input)
        ?? throw new Exception('out of stack');
}

function outcome(string $regex, string $input): array {
    $m = answer($regex, $input);
    $raw = 'preg_match(' . shown($regex) . ', ' . shown($input) . ")\n→ ";
    if ($m === false) return ['span' => null, 'groups' => [], 'raw' => $raw . '0'];
    $chars = fn(int $bytes) => preg_match_all('/[^\x80-\xbf]/', substr($input, 0, $bytes));
    $spans = [];
    foreach ($m as $key => [$text, $at]) {
        if (is_int($key)) $spans[$key] = $text === null ? null : [$chars($at), $chars($at + strlen($text))];
    }
    $texts = array_map(fn($g) => $g[0] === null ? 'null' : shown($g[0]), $m);
    $shown = implode(', ', array_map(fn($k, $t) => (is_int($k) ? $k : "'$k'") . " => $t", array_keys($texts), $texts));
    return ['span' => $spans[0], 'groups' => array_slice($spans, 1), 'raw' => $raw . "1, [$shown]"];
}

/** A PHP string literal. */
function shown(string $s): string {
    if (!preg_match('/[\x00-\x1f\x7f]/', $s)) return "'" . addcslashes($s, "\\'") . "'";
    return '"' . preg_replace_callback('/[\x00-\x1f\x7f"$\\\\]/', fn($c) => match ($c[0]) {
        "\n" => '\n', "\r" => '\r', "\t" => '\t', '"', '$', '\\' => '\\' . $c[0],
        default => sprintf('\x%02x', ord($c[0])),
    }, $s) . '"';
}

function handle(array $req): array {
    $ok = ['id' => $req['id'], 'ok' => true];
    $op = $req['op'] ?? 'full';
    if ($op === 'version') return $ok + ['engine' => 'pcre2', 'version' => explode(' ', PCRE_VERSION)[0], 'host' => 'PHP ' . PHP_VERSION];
    $inputs = $req['inputs'] ?? [];
    $mode = $op === 'compile' ? 'search' : ($op === 'full' || $op === 'search' ? $op : $req['mode'] ?? 'full');
    try {
        $regex = expression($req['pattern'], $mode);
    } catch (Rejected $e) {
        return ['id' => $req['id'], 'ok' => false, 'error' => $e->getMessage()];
    }
    if ($op === 'compile') return $ok + ['results' => []];
    if ($op === 'match') return $ok + ['matches' => array_map(fn($s) => outcome($regex, $s), $inputs)];
    if ($op === 'time') return $ok + ['times' => array_map(function ($s) use ($regex) {
        $t0 = hrtime(true);
        $m = run($regex, $s);
        $t = hrtime(true) - $t0;
        return $m === null ? null : $t;
    }, $inputs)];
    return $ok + ['results' => array_map(fn($s) => answer($regex, $s) !== false, $inputs)];
}

while (($line = fgets(STDIN)) !== false) {
    if (trim($line) === '') continue;
    try {
        $reply = handle(json_decode($line, true, 512, JSON_THROW_ON_ERROR));
    } catch (Throwable $e) { // never die: the harness depends on one reply per request
        $reply = ['id' => null, 'ok' => false, 'error' => 'runner: ' . $e->getMessage()];
    }
    echo json_encode($reply, JSON_INVALID_UTF8_SUBSTITUTE), "\n";
    flush();
}
