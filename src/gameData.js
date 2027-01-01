export const RESOLUTION_STORAGE_KEY = 'robotplanet_resolution';

export const RESOLUTION_PRESETS = {
    '1920x1200': {
        id: '1920x1200',
        label: '1920 × 1200',
        subLabel: '16:10 와이드',
        width: 1920,
        height: 1200,
        aspect: 1920 / 1200
    },
    '1440x1080': {
        id: '1440x1080',
        label: '1440 × 1080',
        subLabel: '4:3 클래식',
        width: 1440,
        height: 1080,
        aspect: 1440 / 1080
    }
};

export const GAME_CONSTANTS = {
    MAX_HP: 100,
    SPEED_LAND: 10,
    SPEED_WATER: 8,
    CAMO_DURATION: 10.0,
    CAMO_COOLDOWN: 30.0,
    CAMO_SUCCESS_CHANCE: 0.5,
    HEART_SPAWN_INTERVAL: 30.0,
    HEART_LIFETIME: 10.0,
    HEART_HEAL_AMOUNT: 30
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
        disabled: true,
        desc: '현재 비활성화됨 (현재 버전에서는 총만 사용 가능)'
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
        disabled: false,
        desc: '원거리 사격 · 데미지 7 · 장탄 18발 · 좌클릭 발사(유지 시 연사) / 우클릭 재장전(1초)'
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
        disabled: true,
        desc: '현재 비활성화됨 (추후 재활성화 예정)'
    },
    bomb: {
        id: 'bomb',
        name: '폭탄',
        type: 'throwable',
        damage: 75,
        throwDistFactor: 6.2,
        flightTime: 0.52,
        explosionRadiusFactor: 2.6,
        disabled: true,
        desc: '현재 비활성화됨 (추후 재활성화 예정)'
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
