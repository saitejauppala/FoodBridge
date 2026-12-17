package org.foodbridge.access;

import static org.foodbridge.common.Failure.forbidden;

public record Actor(long id, String role, Long org, String decision) {
    public boolean donor() { return role.equals("DONOR"); }
    public void reviewer() {
        if (!role.equals("REVIEWER") || org != null) throw forbidden();
    }
    public void member() {
        if (org == null || !"APPROVED".equals(decision) || !(donor() || role.equals("RECIPIENT")))
            throw forbidden();
    }
    public void require(String expected) {
        member();
        if (!role.equals(expected)) throw forbidden();
    }
}
