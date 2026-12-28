/**
 * Tactical CombatDirector shared across 1:1 and 1:N encounters.
 * Re-evaluates alive enemies every tokenInterval seconds and assigns:
 *   - ENGAGER (up to maxEngagers): holds an Attack Token, actively engages
 *   - FLANKER (up to maxFlankers): orbits player on left/right ±60..120 deg flanks
 *   - SKIRMISHER (remaining): harasses from outer range band
 */
export function createCombatDirector(options = {}) {
    const tokenInterval = options.tokenInterval ?? 0.48;
    const maxEngagers = options.maxEngagers ?? 2;
    const maxFlankers = options.maxFlankers ?? 2;

    let timer = 0;

    function reset() {
        timer = 0;
    }

    function update(dt, player, controllers) {
        const alive = controllers.filter((c) => c && c.unit.state.hp > 0);
        if (alive.length === 0) return;

        // In 1:1 combat, the single enemy always holds engagement authority
        if (alive.length === 1) {
            alive[0].role = 'ENGAGER';
            alive[0].hasAttackToken = true;
            return;
        }

        timer -= dt;
        if (timer > 0) return;
        timer = tokenInterval;

        const px = player.state.x;
        const pz = player.state.z;

        const scored = alive.map((ai) => {
            const st = ai.unit.state;
            const dist = Math.hypot(st.x - px, st.z - pz);
            const hpBonus = (st.hp / st.maxHp) * 3.0;
            const ammoPenalty = st.reloadTimer > 0 || st.ammo <= 0 ? 50 : 0;
            return {
                ai,
                score: dist - hpBonus + ammoPenalty
            };
        });

        scored.sort((a, b) => a.score - b.score);

        let engagerCount = 0;
        let flankerCount = 0;
        let nextFlankSide = 1;

        for (const { ai } of scored) {
            const st = ai.unit.state;
            const reloading = st.weapon === 'gun' && (st.reloadTimer > 0 || st.ammo <= 0);

            if (!reloading && engagerCount < maxEngagers) {
                ai.role = 'ENGAGER';
                ai.hasAttackToken = true;
                engagerCount += 1;
            } else if (flankerCount < maxFlankers) {
                ai.role = 'FLANKER';
                ai.hasAttackToken = false;
                ai.flankSide = nextFlankSide;
                nextFlankSide *= -1;
                flankerCount += 1;
            } else {
                ai.role = 'SKIRMISHER';
                ai.hasAttackToken = false;
            }
        }
    }

    return {
        reset,
        update
    };
}
