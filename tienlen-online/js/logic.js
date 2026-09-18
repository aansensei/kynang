/* ================= LOGIC MODULE ================= */
const Logic = {
    analyzeCombo: function (cards) {
        if (!cards || cards.length === 0) return null;
        cards.sort((a, b) => (a.rankIdx !== b.rankIdx) ? a.rankIdx - b.rankIdx : a.suitIdx - b.suitIdx);

        const len = cards.length;
        const maxVal = cards[len - 1].value;
        const ranks = cards.map(c => c.rankIdx);

        if (len === 1) return { type: 'rac', highest: maxVal, length: 1, rank: ranks[0], rankStr: cards[0].rank };
        if (len === 2 && ranks[0] === ranks[1]) return { type: 'doi', highest: maxVal, length: 2, rank: ranks[0], rankStr: cards[0].rank };
        if (len === 3 && ranks[0] === ranks[1] && ranks[1] === ranks[2]) return { type: 'sam', highest: maxVal, length: 3 };
        if (len === 4 && ranks[0] === ranks[3]) return { type: 'tuquy', highest: maxVal, length: 4 };

        if (len === 6 && !cards.some(c => c.rank === '2')) {
            let is3Thong = true;
            for (let i = 0; i < 3; i++) { if (ranks[i * 2] !== ranks[i * 2 + 1]) is3Thong = false; }
            if (ranks[2] !== ranks[0] + 1 || ranks[4] !== ranks[2] + 1) is3Thong = false;
            if (is3Thong) return { type: '3thong', highest: maxVal, length: 6 };
        }

        if (len === 8 && !cards.some(c => c.rank === '2')) {
            let is4Thong = true;
            for (let i = 0; i < 4; i++) { if (ranks[i * 2] !== ranks[i * 2 + 1]) is4Thong = false; }
            if (ranks[2] !== ranks[0] + 1 || ranks[4] !== ranks[2] + 1 || ranks[6] !== ranks[4] + 1) is4Thong = false;
            if (is4Thong) return { type: '4thong', highest: maxVal, length: 8 };
        }

        if (len >= 3 && !cards.some(c => c.rank === '2')) {
            let isStraight = true;
            for (let i = 0; i < len - 1; i++) { if (ranks[i + 1] !== ranks[i] + 1) { isStraight = false; break; } }
            if (isStraight) return { type: 'sanh', highest: maxVal, length: len };
        }
        return null;
    },

    checkMove: function (cards, isFirstGameEver, isFirstTurn) {
        const myCombo = Logic.analyzeCombo(cards);
        if (!myCombo) return false;

        if (isFirstGameEver && isFirstTurn) {
            if (!cards.some(c => c.value === GameState.openingCardValue)) return false;
        }

        if (GameState.lastPlayedCards.length === 0) return true;

        const tableCombo = Logic.analyzeCombo(GameState.lastPlayedCards);
        if (!tableCombo) return true;

        if (tableCombo.type === 'rac' && GameState.lastPlayedCards[0].rank === '2') {
            if (myCombo.type === '3thong') return true;
            if (myCombo.type === 'tuquy') return true;
            if (myCombo.type === '4thong') return true;
            if (myCombo.type === 'rac' && myCombo.rankStr === '2' && myCombo.highest > tableCombo.highest) return true;
        }
        if (tableCombo.type === 'doi' && GameState.lastPlayedCards[0].rank === '2') {
            if (myCombo.type === 'tuquy') return true;
            if (myCombo.type === '4thong') return true;
            if (myCombo.type === 'doi' && myCombo.rankStr === '2' && myCombo.highest > tableCombo.highest) return true;
        }
        if (tableCombo.type === '3thong') {
            if (myCombo.type === '3thong' && myCombo.highest > tableCombo.highest) return true;
            if (myCombo.type === 'tuquy') return true;
            if (myCombo.type === '4thong') return true;
        }
        if (tableCombo.type === 'tuquy') {
            if (myCombo.type === 'tuquy' && myCombo.highest > tableCombo.highest) return true;
            if (myCombo.type === '4thong') return true;
        }
        if (tableCombo.type === '4thong') {
            if (myCombo.type === '4thong' && myCombo.highest > tableCombo.highest) return true;
        }

        if (myCombo.type !== tableCombo.type) return false;
        if (myCombo.length !== tableCombo.length) return false;
        return myCombo.highest > tableCombo.highest;
    },

    getAllGroups: function (hand, size) {
        let groups = {};
        hand.forEach(c => {
            if (!groups[c.rankIdx]) groups[c.rankIdx] = [];
            groups[c.rankIdx].push(c);
        });
        let result = [];
        for (let r in groups) {
            if (groups[r].length >= size) {
                let g = groups[r];
                if (size === 2) {
                    for (let i = 0; i < g.length - 1; i++) for (let j = i + 1; j < g.length; j++) result.push([g[i], g[j]]);
                } else if (size === 3 && g.length >= 3) {
                    result.push(g.slice(0, 3));
                } else if (size === 4) {
                    result.push(g);
                }
            }
        }
        return result;
    },

    getAllSequences: function (hand, len) {
        let results = [];
        for (let i = 0; i < hand.length; i++) {
            if (hand[i].rank === '2') continue;
            Logic.findSeqRecursive(hand, [hand[i]], len, results);
        }
        return results;
    },

    findSeqRecursive: function (hand, currentSeq, targetLen, results) {
        if (currentSeq.length === targetLen) {
            results.push([...currentSeq]);
            return;
        }
        const lastCard = currentSeq[currentSeq.length - 1];
        let startIdx = hand.indexOf(lastCard) + 1;
        for (let i = startIdx; i < hand.length; i++) {
            if (hand[i].rankIdx === lastCard.rankIdx + 1 && hand[i].rank !== '2') {
                Logic.findSeqRecursive(hand, [...currentSeq, hand[i]], targetLen, results);
                while (i + 1 < hand.length && hand[i + 1].rankIdx === hand[i].rankIdx) i++;
            }
        }
    },

    find3DoiThongAll: function (hand) {
        let results = [];
        let pairs = Logic.getAllGroups(hand, 2);
        pairs.sort((a, b) => a[0].rankIdx - b[0].rankIdx);
        for (let i = 0; i < pairs.length - 2; i++) {
            if (pairs[i + 1][0].rankIdx === pairs[i][0].rankIdx + 1 &&
                pairs[i + 2][0].rankIdx === pairs[i + 1][0].rankIdx + 1 &&
                pairs[i + 2][0].rank !== '2') {
                results.push([...pairs[i], ...pairs[i + 1], ...pairs[i + 2]]);
            }
        }
        return results;
    },

    find4DoiThongAll: function (hand) {
        let results = [];
        let pairs = Logic.getAllGroups(hand, 2);
        pairs.sort((a, b) => a[0].rankIdx - b[0].rankIdx);
        for (let i = 0; i < pairs.length - 3; i++) {
            if (pairs[i + 1][0].rankIdx === pairs[i][0].rankIdx + 1 &&
                pairs[i + 2][0].rankIdx === pairs[i + 1][0].rankIdx + 1 &&
                pairs[i + 3][0].rankIdx === pairs[i + 2][0].rankIdx + 1 &&
                pairs[i + 3][0].rank !== '2') {
                results.push([...pairs[i], ...pairs[i + 1], ...pairs[i + 2], ...pairs[i + 3]]);
            }
        }
        return results;
    },

    getLegalMoves: function (hand, tableCards) {
        let moves = [];
        const handCopy = [...hand];
        const tableCombo = Logic.analyzeCombo(tableCards);

        let singles = handCopy.map(c => [c]);
        let pairs = Logic.getAllGroups(handCopy, 2);
        let triples = Logic.getAllGroups(handCopy, 3);
        let quads = Logic.getAllGroups(handCopy, 4);
        let straights = [];
        for (let len = 3; len <= 12; len++) straights = straights.concat(Logic.getAllSequences(handCopy, len));
        let threePairs = Logic.find3DoiThongAll(handCopy);
        let fourPairs = Logic.find4DoiThongAll(handCopy);

        if (!tableCombo) {
            moves = [...straights, ...threePairs, ...fourPairs, ...quads, ...triples, ...pairs, ...singles];
            if (GameState.isFirstGameEver && GameState.playedCardsHistory.size === 0) {
                moves = moves.filter(move => move.some(card => card.value === GameState.openingCardValue));
            }
        } else {
            if (tableCombo.type === 'rac') {
                singles.forEach(m => { if (Logic.checkMove(m, false, false)) moves.push(m); });
                if (tableCards[0].rank === '2') {
                    quads.forEach(m => moves.push(m));
                    threePairs.forEach(m => moves.push(m));
                    fourPairs.forEach(m => moves.push(m));
                }
            } else if (tableCombo.type === 'doi') {
                pairs.forEach(m => { if (Logic.checkMove(m, false, false)) moves.push(m); });
                if (tableCards[0].rank === '2') {
                    quads.forEach(m => moves.push(m));
                    fourPairs.forEach(m => moves.push(m));
                }
            } else if (tableCombo.type === 'sam') {
                triples.forEach(m => { if (Logic.checkMove(m, false, false)) moves.push(m); });
            } else if (tableCombo.type === 'sanh') {
                straights.forEach(m => { if (Logic.checkMove(m, false, false)) moves.push(m); });
            } else if (tableCombo.type === '3thong') {
                threePairs.forEach(m => { if (Logic.checkMove(m, false, false)) moves.push(m); });
                quads.forEach(m => moves.push(m));
                fourPairs.forEach(m => moves.push(m));
            } else if (tableCombo.type === 'tuquy') {
                quads.forEach(m => { if (Logic.checkMove(m, false, false)) moves.push(m); });
                fourPairs.forEach(m => moves.push(m));
            } else if (tableCombo.type === '4thong') {
                fourPairs.forEach(m => { if (Logic.checkMove(m, false, false)) moves.push(m); });
            }
        }
        return moves;
    }
};
