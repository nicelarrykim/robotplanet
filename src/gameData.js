export const GAME_CONSTANTS = {
    MAX_HP: 100,
    SPEED_LAND: 10,
    SPEED_WATER: 8,
    CAMO_DURATION: 10.0,
    CAMO_COOLDOWN: 30.0,
    CAMO_SUCCESS_CHANCE: 0.5,
    VISION_FOV_BASE_DEG: 90,
    VISION_FOV_ALERT_DEG: 120,
    VISION_ALERT_HOLD_SEC: 5.0,
    VISION_RANGE_FACTOR: 18,
    PROXIMITY_WIDTH_MULT: 5,
    ATTACK_REVEAL_SEC: 2.5,
    PLAYER_AIM_ASSIST_DEG: 20
};

export const WEAPONS = {
    fist: {
        id: 'fist',
        name: '주먹',
        type: 'melee',
        damage: 3,
        rangeFactor: 1.55,
        cooldown: 0.34,
        arcDeg: 95,
        desc: '기본 근거리 맨손 공격 (데미지 3)'
    },
    gun: {
        id: 'gun',
        name: '총',
        type: 'ranged',
        damage: 7,
        maxAmmo: 18,
        reloadTime: 1.0,
        cooldown: 0.16,
        bulletSpeedFactor: 14.5,
        bulletRangeFactor: 16.0,
        desc: '원거리 사격 · 데미지 7 · 장탄 18발 · J 발사 / N 재장전(1초)'
    },
    sword: {
        id: 'sword',
        name: '칼',
        type: 'melee',
        damage: 10,
        rangeFactor: 2.05,
        cooldown: 0.40,
        arcDeg: 115,
        canGuard: true,
        desc: '근거리 베기 · 데미지 10 · J 공격 / N 정면 총알 방어(이동불가, WASD 회전)'
    },
    bomb: {
        id: 'bomb',
        name: '폭탄',
        type: 'throwable',
        damage: 75,
        throwDistFactor: 6.2,
        flightTime: 0.52,
        explosionRadiusFactor: 2.6,
        desc: '1회용 투척 무기 · 데미지 75 · 투척 후 주먹(데미지 3)으로 싸움'
    }
};

export const ARMORS = {
    none: {
        id: 'none',
        name: '맨몸',
        desc: '기본 상태 (특수 방어 효과 없음)'
    },
    underwater: {
        id: 'underwater',
        name: '수중 갑옷',
        desc: '물속에 들어가도 이동속도 10 유지 (감소 없음)'
    },
    standard: {
        id: 'standard',
        name: '일반 갑옷',
        desc: '적의 공격 피격 시 데미지 2 흡수'
    },
    camo: {
        id: 'camo',
        name: '보호색 갑옷',
        desc: 'M키로 10초 위장 (쿨타임 30초 · 50% 성공 시 적이 못 봄)'
    }
};

export const FACTORY_TABS = [
    { id: 'weapon', label: '무기' },
    { id: 'armor', label: '갑옷' },
    { id: 'combo1', label: '조합1' },
    { id: 'combo2', label: '조합2' },
    { id: 'skill', label: '스킬' },
    { id: 'misc', label: '기타 아이템' }
];

export const RANDOM_ENEMY_WEAPONS = ['gun', 'sword', 'bomb'];
export const RANDOM_ENEMY_ARMORS = ['underwater', 'standard', 'camo'];
