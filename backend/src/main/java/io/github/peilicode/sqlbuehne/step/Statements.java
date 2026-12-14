package io.github.peilicode.sqlbuehne.step;

import java.util.List;
import java.util.Set;

/** Which stepper handles a statement: SELECT, DML or DDL; everything else is refused with a locale key. */
public final class Statements {

    public enum Kind { SELECT, DML, DDL }

    /** kind, or the locale key why the statement is refused (exactly one of both is set). */
    public record Gate(Kind kind, String refusal) {
    }

    private static final Set<String> DML = Set.of("INSERT", "UPDATE", "DELETE", "MERGE");
    private static final Set<String> DDL = Set.of("CREATE", "ALTER", "DROP");

    private Statements() {
    }

    public static Gate classify(String sql) {
        List<SqlScanner.Token> toks = SqlScanner.tokens(sql);
        if (toks.isEmpty()) {
            return new Gate(null, "api.empty");
        }
        for (SqlScanner.Token t : toks) {
            if (t.kind() == ';') {
                return new Gate(null, "api.oneStatement");
            }
        }
        String first = toks.get(0).kind() == 'w' ? toks.get(0).upper() : "";
        if ("SELECT".equals(first) || "WITH".equals(first)) {
            return new Gate(Kind.SELECT, null);
        }
        if (DML.contains(first)) {
            return new Gate(Kind.DML, null);
        }
        if (DDL.contains(first)) {
            return new Gate(Kind.DDL, null);
        }
        return new Gate(null, "api.notSupported");
    }
}
