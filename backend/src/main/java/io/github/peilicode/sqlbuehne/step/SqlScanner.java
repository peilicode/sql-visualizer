package io.github.peilicode.sqlbuehne.step;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Finds the clauses of one SELECT in the original SQL text (character ranges). Strings, quoted
 * identifiers, comments and parentheses are skipped, so only top-level keywords count. The parser
 * (JSqlParser) decides what the statement means; this class only says where each part is written.
 */
public final class SqlScanner {

    public record Range(int start, int end) {
        public String text(String sql) {
            return sql.substring(start, end);
        }
    }

    /** kind: 'w' word, 'n' number, 's' string literal, 'q' quoted identifier, or the character itself. */
    public record Token(String upper, int start, int end, int depth, char kind) {
    }

    /** One item of the FROM clause: the first table, a comma join or an ANSI join. */
    public record FromItem(char kind, Range range, Range tableRef, Range condition) {
        public static final char FIRST = 'F';
        public static final char COMMA = 'C';
        public static final char JOIN = 'J';
    }

    public record Clauses(Range select, Range distinct, Range selectList, Range from, List<FromItem> fromItems,
                          Range where, Range whereCond, Range groupBy, Range groupByList, Range having, Range havingCond,
                          Range orderBy, Range orderByList, Range fetch, List<String> otherClauses) {
    }

    private static final Set<String> CLAUSE_WORDS = Set.of(
            "FROM", "WHERE", "GROUP", "HAVING", "ORDER", "OFFSET", "FETCH", "CONNECT", "START", "UNION", "INTERSECT",
            "MINUS", "EXCEPT", "FOR", "MODEL", "WINDOW", "QUALIFY", "PIVOT", "UNPIVOT");
    private static final Set<String> JOIN_WORDS = Set.of("INNER", "LEFT", "RIGHT", "FULL", "CROSS", "NATURAL", "JOIN", "OUTER");

    private SqlScanner() {
    }

    /** Index after the statement text, without a trailing semicolon and whitespace. */
    public static int statementEnd(String sql) {
        int end = sql.length();
        while (end > 0 && Character.isWhitespace(sql.charAt(end - 1))) {
            end--;
        }
        if (end > 0 && sql.charAt(end - 1) == ';') {
            end--;
            while (end > 0 && Character.isWhitespace(sql.charAt(end - 1))) {
                end--;
            }
        }
        return end;
    }

    public static List<Token> tokens(String sql) {
        List<Token> out = new ArrayList<>();
        int end = statementEnd(sql);
        int depth = 0;
        int i = 0;
        while (i < end) {
            char ch = sql.charAt(i);
            if (Character.isWhitespace(ch)) {
                i++;
            } else if (ch == '-' && i + 1 < end && sql.charAt(i + 1) == '-') {
                while (i < end && sql.charAt(i) != '\n') {
                    i++;
                }
            } else if (ch == '/' && i + 1 < end && sql.charAt(i + 1) == '*') {
                int close = sql.indexOf("*/", i + 2);
                i = close < 0 ? end : close + 2;
            } else if ((ch == 'q' || ch == 'Q') && i + 2 < end && sql.charAt(i + 1) == '\'') {
                char open = sql.charAt(i + 2);
                char close = switch (open) { case '[' -> ']'; case '{' -> '}'; case '(' -> ')'; case '<' -> '>'; default -> open; };
                int j = sql.indexOf(close + "'", i + 3);
                int stop = j < 0 ? end : j + 2;
                out.add(new Token(null, i, stop, depth, 's'));
                i = stop;
            } else if (ch == '\'') {
                int j = i + 1;
                while (j < end) {
                    if (sql.charAt(j) == '\'') {
                        if (j + 1 < end && sql.charAt(j + 1) == '\'') {
                            j += 2;
                            continue;
                        }
                        break;
                    }
                    j++;
                }
                int stop = Math.min(j + 1, end);
                out.add(new Token(null, i, stop, depth, 's'));
                i = stop;
            } else if (ch == '"') {
                int j = sql.indexOf('"', i + 1);
                int stop = j < 0 ? end : j + 1;
                out.add(new Token(sql.substring(i + 1, stop - 1), i, stop, depth, 'q'));
                i = stop;
            } else if (Character.isLetter(ch)) {
                int j = i + 1;
                while (j < end && (Character.isLetterOrDigit(sql.charAt(j)) || "_$#".indexOf(sql.charAt(j)) >= 0)) {
                    j++;
                }
                out.add(new Token(sql.substring(i, j).toUpperCase(), i, j, depth, 'w'));
                i = j;
            } else if (Character.isDigit(ch) || (ch == '.' && i + 1 < end && Character.isDigit(sql.charAt(i + 1)))) {
                int j = i + 1;
                while (j < end && (Character.isLetterOrDigit(sql.charAt(j)) || sql.charAt(j) == '.')) {
                    j++;
                }
                out.add(new Token(sql.substring(i, j), i, j, depth, 'n'));
                i = j;
            } else {
                if (ch == ')') {
                    depth--;
                }
                out.add(new Token(String.valueOf(ch), i, i + 1, depth, ch));
                if (ch == '(') {
                    depth++;
                }
                i++;
            }
        }
        return out;
    }

    /** Range [start, end) without surrounding whitespace. */
    public static Range trim(String sql, int start, int end) {
        while (start < end && Character.isWhitespace(sql.charAt(start))) {
            start++;
        }
        while (end > start && Character.isWhitespace(sql.charAt(end - 1))) {
            end--;
        }
        return new Range(start, end);
    }

    public static Clauses clauses(String sql) {
        List<Token> toks = tokens(sql);
        int end = statementEnd(sql);
        // top-level clause starts
        List<int[]> starts = new ArrayList<>(); // {tokenIndex}
        List<String> names = new ArrayList<>();
        for (int k = 0; k < toks.size(); k++) {
            Token t = toks.get(k);
            if (t.depth() != 0 || t.kind() != 'w') {
                continue;
            }
            if (k == 0 && "SELECT".equals(t.upper())) {
                starts.add(new int[]{k});
                names.add("SELECT");
            } else if (CLAUSE_WORDS.contains(t.upper())) {
                String name = t.upper();
                String next = k + 1 < toks.size() ? toks.get(k + 1).upper() : null;
                if (("GROUP".equals(name) || "ORDER".equals(name) || "CONNECT".equals(name)) && !"BY".equals(next)) {
                    continue;
                }
                if ("START".equals(name) && !"WITH".equals(next)) {
                    continue;
                }
                if ("FOR".equals(name) && !"UPDATE".equals(next)) {
                    continue;
                }
                if ("FETCH".equals(name) && names.contains("FETCH")) {
                    continue;
                }
                if ("OFFSET".equals(name) || "FETCH".equals(name)) {
                    if (names.contains("OFFSET") && "FETCH".equals(name)) {
                        continue; // OFFSET … FETCH is one clause
                    }
                }
                starts.add(new int[]{k});
                names.add(name);
            }
        }
        Range select = null, distinct = null, selectList = null, from = null, where = null, whereCond = null;
        Range groupBy = null, groupByList = null, having = null, havingCond = null, orderBy = null, orderByList = null, fetch = null;
        List<FromItem> fromItems = new ArrayList<>();
        List<String> other = new ArrayList<>();
        for (int s = 0; s < starts.size(); s++) {
            int k = starts.get(s)[0];
            int a = toks.get(k).start();
            int b = s + 1 < starts.size() ? toks.get(starts.get(s + 1)[0]).start() : end;
            Range whole = trim(sql, a, b);
            String name = names.get(s);
            switch (name) {
                case "SELECT" -> {
                    select = whole;
                    int bodyFrom = toks.get(k).end();
                    Token next = k + 1 < toks.size() ? toks.get(k + 1) : null;
                    if (next != null && next.kind() == 'w' && Set.of("DISTINCT", "UNIQUE").contains(next.upper())) {
                        distinct = new Range(next.start(), next.end());
                        bodyFrom = next.end();
                    } else if (next != null && next.kind() == 'w' && "ALL".equals(next.upper())) {
                        bodyFrom = next.end();
                    }
                    selectList = trim(sql, bodyFrom, b);
                }
                case "FROM" -> {
                    from = whole;
                    fromItems = fromItems(sql, toks, k, b);
                }
                case "WHERE" -> {
                    where = whole;
                    whereCond = trim(sql, toks.get(k).end(), b);
                }
                case "GROUP" -> {
                    groupBy = whole;
                    groupByList = trim(sql, toks.get(k + 1).end(), b);
                }
                case "HAVING" -> {
                    having = whole;
                    havingCond = trim(sql, toks.get(k).end(), b);
                }
                case "ORDER" -> {
                    orderBy = whole;
                    orderByList = trim(sql, toks.get(k + 1).end(), b);
                }
                case "OFFSET", "FETCH" -> fetch = whole;
                default -> other.add(name);
            }
        }
        return new Clauses(select, distinct, selectList, from, fromItems, where, whereCond, groupBy, groupByList,
                having, havingCond, orderBy, orderByList, fetch, other);
    }

    private static List<FromItem> fromItems(String sql, List<Token> toks, int fromTok, int clauseEnd) {
        List<FromItem> items = new ArrayList<>();
        List<Integer> itemStarts = new ArrayList<>(); // char positions
        List<Character> kinds = new ArrayList<>();
        itemStarts.add(toks.get(fromTok).start());
        kinds.add(FromItem.FIRST);
        boolean inJoinPrefix = false;
        for (int k = fromTok + 1; k < toks.size() && toks.get(k).start() < clauseEnd; k++) {
            Token t = toks.get(k);
            if (t.depth() != 0) {
                continue;
            }
            if (t.kind() == ',') {
                itemStarts.add(t.start());
                kinds.add(FromItem.COMMA);
                inJoinPrefix = false;
            } else if (t.kind() == 'w' && JOIN_WORDS.contains(t.upper())) {
                if (!inJoinPrefix) {
                    itemStarts.add(t.start());
                    kinds.add(FromItem.JOIN);
                }
                inJoinPrefix = !"JOIN".equals(t.upper());
            } else {
                inJoinPrefix = false;
            }
        }
        for (int i = 0; i < itemStarts.size(); i++) {
            int a = itemStarts.get(i);
            int b = i + 1 < itemStarts.size() ? itemStarts.get(i + 1) : clauseEnd;
            Range range = trim(sql, a, b);
            char kind = kinds.get(i);
            // table reference: after FROM / "," / "... JOIN", up to ON / USING
            int refStart = a;
            int refEnd = range.end();
            Range cond = null;
            boolean afterJoinWord = kind != FromItem.JOIN;
            for (Token t : toks) {
                if (t.start() < a || t.start() >= range.end() || t.depth() != 0) {
                    continue;
                }
                if (kind == FromItem.FIRST && t.start() == a) {
                    refStart = t.end();
                } else if (kind == FromItem.COMMA && t.start() == a) {
                    refStart = t.end();
                } else if (kind == FromItem.JOIN && !afterJoinWord && t.kind() == 'w' && "JOIN".equals(t.upper())) {
                    refStart = t.end();
                    afterJoinWord = true;
                } else if (afterJoinWord && t.kind() == 'w' && ("ON".equals(t.upper()) || "USING".equals(t.upper()))) {
                    refEnd = t.start();
                    cond = trim(sql, "ON".equals(t.upper()) ? t.end() : t.start(), range.end());
                    break;
                }
            }
            items.add(new FromItem(kind, range, trim(sql, refStart, refEnd), cond));
        }
        return items;
    }

    /** Splits a list (select list, GROUP BY list, ORDER BY list) at top-level commas. */
    public static List<Range> splitList(String sql, Range list) {
        List<Range> out = new ArrayList<>();
        if (list == null) {
            return out;
        }
        int depth = 0;
        int start = list.start();
        for (Token t : tokens(sql)) {
            if (t.start() < list.start() || t.start() >= list.end()) {
                continue;
            }
            if (t.kind() == '(') {
                depth++;
            } else if (t.kind() == ')') {
                depth--;
            } else if (t.kind() == ',' && depth == 0) {
                out.add(trim(sql, start, t.start()));
                start = t.end();
            }
        }
        out.add(trim(sql, start, list.end()));
        return out;
    }

    /** Top-level AND parts of a condition. */
    public static List<Range> splitAnd(String sql, Range cond) {
        List<Range> out = new ArrayList<>();
        int depth = 0;
        int start = cond.start();
        boolean inBetween = false;
        for (Token t : tokens(sql)) {
            if (t.start() < cond.start() || t.start() >= cond.end()) {
                continue;
            }
            if (t.kind() == '(') {
                depth++;
            } else if (t.kind() == ')') {
                depth--;
            } else if (depth == 0 && t.kind() == 'w') {
                if ("BETWEEN".equals(t.upper())) {
                    inBetween = true;
                } else if ("AND".equals(t.upper())) {
                    if (inBetween) {
                        inBetween = false;
                    } else {
                        out.add(trim(sql, start, t.start()));
                        start = t.end();
                    }
                } else if ("OR".equals(t.upper())) {
                    return List.of(cond); // OR at top level: one part
                }
            }
        }
        out.add(trim(sql, start, cond.end()));
        return out;
    }

    /** Calls of the given functions inside a range (any depth), e.g. aggregates; with WITHIN GROUP (…) and OVER (…). */
    public static List<Range> functionCalls(String sql, Range in, Set<String> names) {
        List<Range> out = new ArrayList<>();
        if (in == null) {
            return out;
        }
        List<Token> toks = tokens(sql);
        for (int k = 0; k < toks.size() - 1; k++) {
            Token t = toks.get(k);
            if (t.start() < in.start() || t.end() > in.end() || t.kind() != 'w' || !names.contains(t.upper())) {
                continue;
            }
            if (toks.get(k + 1).kind() != '(') {
                continue;
            }
            if (k > 0 && toks.get(k - 1).kind() == '.') {
                continue; // schema.function, not an aggregate
            }
            int close = matching(toks, k + 1);
            int stop = toks.get(close).end();
            int next = close + 1;
            for (String suffix : new String[]{"WITHIN", "OVER"}) {
                if (next < toks.size() && suffix.equals(toks.get(next).upper())) {
                    int open = next + 1;
                    while (open < toks.size() && toks.get(open).kind() != '(') {
                        open++;
                    }
                    if (open < toks.size()) {
                        close = matching(toks, open);
                        stop = toks.get(close).end();
                        next = close + 1;
                    }
                }
            }
            out.add(new Range(t.start(), stop));
            k = next - 1;
        }
        return out;
    }

    private static int matching(List<Token> toks, int open) {
        int depth = 0;
        for (int k = open; k < toks.size(); k++) {
            if (toks.get(k).kind() == '(') {
                depth++;
            } else if (toks.get(k).kind() == ')') {
                depth--;
                if (depth == 0) {
                    return k;
                }
            }
        }
        return toks.size() - 1;
    }
}
