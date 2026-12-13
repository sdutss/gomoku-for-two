const { SIZE } = require('./rules');

// Freestyle analysis for the first three turns, generated offline with Rapfi
// 1387d11312190ec66665d361ff07a7c70221b78a and network revision 7eeb19b55219a48138756293f92211a1539bab4d.
const openings = {
  '1s': 65, '1t': 81, '1u': 65, '1v': 65, '28': 65,
  '29': 96, '2a': 67, '2o': 84, '2p': 112, '34': 97,
  '341s': 97, '341t': 111, '341u': 113, '341v': 111, '3428': 97,
  '3429': 98, '342a': 96, '342o': 81, '342p': 81,
  '1s1t1u': 82, '1s1t1v': 82, '1s1t27': 78, '1s1t28': 96, '1s1t29': 82,
  '1s1t2a': 96, '1s1t2m': 79, '1s1t2n': 94, '1s1t2o': 80, '1s1t2p': 96,
  '1t291s': 66, '1t291u': 64, '1t291v': 68, '1t291w': 67, '1t2927': 93,
  '1t2928': 50, '1t292a': 67, '1t292b': 64, '1t292m': 64, '1t292n': 110,
  '1t292o': 95, '1t292p': 95, '1t292q': 52, '1t2931': 50, '1t2932': 95,
  '1t2933': 50, '1t2934': 64, '1t2935': 94, '1u1t1s': 82, '1u1t1v': 82,
  '1u1t27': 82, '1u1t28': 52, '1u1t29': 96, '1u1t2a': 50, '1u1t2m': 80,
  '1u1t2n': 79, '1u1t2o': 81, '1u1t2p': 51, '1v1t1s': 82, '1v1t1u': 82,
  '1v1t27': 78, '1v1t28': 94, '1v1t29': 95, '1v1t2a': 97, '1v1t2m': 96,
  '1v1t2n': 81, '1v1t2o': 111, '1v1t2p': 82, '281t1s': 96, '281t1u': 94,
  '281t1v': 96, '281t27': 94, '281t29': 82, '281t2a': 79, '281t2m': 66,
  '281t2n': 94, '281t2o': 64, '281t2p': 79, '292o1s': 97, '292o1t': 97,
  '292o1u': 65, '292o1v': 95, '292o1w': 80, '292o27': 67, '292o28': 79,
  '292o2a': 83, '292o2b': 80, '292o2m': 79, '292o2n': 67, '292o2p': 113,
  '292o2q': 83, '292o31': 95, '292o32': 80, '292o33': 127, '292o34': 127,
  '292o35': 97, '292o3g': 67, '292o3h': 67, '292o3i': 110, '292o3j': 95,
  '292o3k': 65, '2a1v1t': 80, '2a1v1u': 98, '2a1v28': 83, '2a1v29': 80,
  '2a1v2n': 68, '2a1v2o': 68, '2a1v2p': 96, '2o2c1v': 68, '2o2c1w': 54,
  '2o2c1x': 85, '2o2c1y': 83, '2o2c2a': 68, '2o2c2b': 68, '2o2c2d': 69,
  '2o2c2p': 99, '2o2c2q': 99, '2o2c2r': 68, '2o2c2s': 69, '2o2c34': 68,
  '2o2c35': 100, '2o2c36': 85, '2o2c37': 68, '2p3428': 113, '2p3429': 113,
  '2p342a': 81, '2p342n': 98, '2p342o': 98, '2p3432': 95, '2p3433': 83,
  '2p343h': 111, '2p343i': 125, '2p343j': 96, '2p343w': 83, '2p343x': 113,
  '2p343y': 126, '342p1t': 128, '342p1u': 126, '342p1v': 126, '342p28': 96,
  '342p29': 110, '342p2a': 126, '342p2n': 110, '342p2o': 80, '342p32': 113,
  '342p33': 110, '342p3h': 98, '342p3i': 98, '342p3j': 111,
};

const symmetries = Array.from({ length: 8 }, (_, index) =>
  Array.from({ length: SIZE * SIZE }, (_, i) => {
    const column = i % SIZE, row = Math.floor(i / SIZE);
    const x = index & 1 ? row : column;
    const y = index & 1 ? column : row;
    return (index & 4 ? SIZE - 1 - y : y) * SIZE + (index & 2 ? SIZE - 1 - x : x);
  }));

function openingMove(moves, color) {
  if (!moves.length || moves.length > 3 || color !== moves.length % 2 + 1) return null;
  if (moves.some((move, index) => move.color !== index % 2 + 1)) return null;

  let canonical = null, transform;
  for (const symmetry of symmetries) {
    const key = moves.map(({ i }) => symmetry[i].toString(36).padStart(2, '0')).join('');
    if (canonical === null || key < canonical) {
      canonical = key;
      transform = symmetry;
    }
  }
  const reply = openings[canonical];
  return reply == null ? null : transform.indexOf(reply);
}

module.exports = { openingMove };
