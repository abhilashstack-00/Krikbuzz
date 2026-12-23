// The words behind wordFilter.js, in English, Hindi and Hinglish. Only whole words and phrases
// match, so every form that should be blocked needs an entry of its own.
//
// Check a new word against cricket talk before adding it. "chod" and "chut" are missing on
// purpose: "catch chod diya" and "catch chut gaya" both mean that someone dropped a catch.

// Never let through, whatever the rest of the message says.
const BLOCKED = [
  'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'fuckin', 'fuckoff', 'fuckyou', 'fck', 'fcking', 'fk', 'fking', 'fuk',
  'motherfucker', 'motherfuckers', 'motherfucking', 'bitch', 'bitches', 'btch', 'bastard', 'bastards', 'cunt', 'cunts',
  'asshole', 'assholes', 'ahole', 'arsehole', 'arseholes', 'dickhead', 'dickheads', 'wanker', 'wankers', 'slut', 'sluts',
  'whore', 'whores', 'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'faggots', 'retard', 'retards', 'retarded',
  'rape', 'raped', 'rapist', 'piece of shit', 'stfu', 'kys', 'kill yourself', 'kill urself', 'i will kill you', 'i ll kill you',
  'gonna kill you', 'go die', 'go and die',

  'chutiya', 'chutiye', 'chutiyo', 'chutiyon', 'chutiyapa', 'chutia', 'chutya', 'chootiya', 'chtiya',
  'madarchod', 'maderchod', 'madherchod', 'madar chod', 'bhenchod', 'behenchod', 'behnchod', 'bahenchod', 'benchod', 'banchod',
  'penchod', 'bhen chod', 'behen chod', 'bhosdi', 'bhosdike', 'bhosdika', 'bhosadike', 'bhosdiwale', 'bhosda', 'bsdk', 'bkl', 'mkc',
  'gandu', 'gaandu', 'gaand', 'gand mara', 'gand maar', 'randi', 'harami', 'haramkhor', 'haramzada', 'haramzade', 'haramzadi',
  'haramjada', 'haramjade', 'lauda', 'laude', 'lavda', 'lavde', 'lawda', 'lawde', 'lodu', 'lund', 'kutiya', 'chinal', 'jhatu',
  'bhadwa', 'bhadwe', 'bhadva', 'bhadve', 'maa ki chut', 'maa chuda',

  'चूतिया', 'चुतिया', 'चूतिये', 'चुतिये', 'मादरचोद', 'मदरचोद', 'भेनचोद', 'बहनचोद', 'बेहनचोद', 'भोसड़ी', 'भोसड़ीके', 'भोसडीके',
  'भोसड़ीवाले', 'गांडू', 'गाँडू', 'गांड', 'गाँड', 'रंडी', 'रण्डी', 'हरामी', 'हरामखोर', 'हरामज़ादा', 'हरामजादा', 'हरामज़ादे', 'हरामजादे',
  'लौड़ा', 'लौड़े', 'लंड', 'कुतिया', 'छिनाल',
];

// Fine about a shot or a dropped catch, but not about another fan ("you are such a loser").
const RUDE = [
  'idiot', 'idiots', 'moron', 'morons', 'loser', 'losers', 'stupid', 'dumb', 'dumbass', 'pathetic', 'worthless', 'useless',
  'disgusting', 'ugly', 'trash', 'garbage', 'scum', 'clown', 'clowns', 'shit',
  'kutta', 'kutte', 'kamina', 'kamine', 'kaminey', 'gadha', 'gadhe', 'bewakoof', 'bewkoof', 'bevkoof', 'nalayak', 'suar',
  'कुत्ता', 'कुत्ते', 'कमीना', 'कमीने', 'गधा', 'गधे', 'बेवकूफ', 'नालायक', 'सुअर', 'सूअर',
];

module.exports = { BLOCKED, RUDE };
