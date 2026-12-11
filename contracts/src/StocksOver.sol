// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IStockExchange} from "./IStockExchange.sol";

interface IERC20Like {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function approve(address spender, uint256 value) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @title StocksOver
/// @notice One shared 32-square board. Players deposit USDC, roll two dice whenever their cooldown allows,
/// buy company tiles (the money buys that company's stock, held by the tile), pay rent to owners, take tiles
/// over for +20%, draw Rumor cards, spin the Market Wheel and fly anywhere. Tiles reset every Monday.
/// @dev Fair dice: roll() only commits. The result comes from the hash of the block the roll landed in, which
/// nobody knows when the roll is sent, and is applied by reveal() (callable by anyone) from the next block on.
/// A roll that is not revealed within 256 blocks is forfeited, so a bot cannot wait for a better outcome.
contract StocksOver {
    // ---------------------------------------------------------------- board

    enum Kind {
        Start,
        Company,
        Rumor,
        Wheel,
        Safe,
        Fly
    }

    enum Pending {
        None,
        Buy, //         landed on a free tile: buy() or pass()
        Takeover, //    paid rent on someone's tile: takeover() or pass()
        Fly, //         on FLY ANYWHERE: fly(target) or pass()
        RentDebt, //    could not pay rent: settleRentWithTile(tile) hands a tile to the owner
        BankDebt //     could not pay a fine/wheel loss: settleBankDebtWithTile(tile) sells a tile to the bank
    }

    struct Tile {
        address stock; //      stock token behind this tile (zero for non-company squares)
        uint256 basePrice; //  starting price in USDC (6 decimals)
        uint256 price; //      current price; grows x1.2 with every takeover
        address owner; //      zero if nobody owns it
        uint256 stockAmount; // stock tokens held by the tile for its owner
    }

    struct Player {
        bool joined;
        bool out; //           busted: must deposit again before rolling
        bool bonusRoll; //     Double Down card: next roll skips the cooldown
        uint8 pos;
        Pending pending;
        uint8 pendingTile;
        uint40 lastRoll;
        uint16 tilesOwned;
        uint256 balance; //    USDC available to play with
        uint256 debt; //       amount owed while pending is RentDebt/BankDebt
        address creditor; //   tile owner owed rent while pending is RentDebt
        uint64 rollBlock; //   block of a committed roll waiting for reveal (0 = none)
        uint32 rollDay; //     UTC day of rollsToday
        uint16 rollsToday; //  rolls used today (DAILY_ROLLS per day)
        int256 netIn; //       deposits minus withdrawals
        uint256 stockValue; // USDC value (at purchase) of all stock this player received through the game
    }

    uint8 public constant SQUARES = 32;
    uint256 public constant TOLL_BPS = 2500; //        landing on an owned tile buys 25% of the tile price in stock
    uint256 public constant OWNER_CUT_BPS = 2000; //   ...of which 20% of the stock goes to the owner, 80% to the lander
    uint256 public constant SET_CUT_BPS = 4000; //     owner of all 3 tiles in a sector gets 40% instead
    uint256 public constant TAKEOVER_BPS = 12000; //   takeover costs 120% of price
    uint256 public constant OWNER_BPS = 11000; //      previous owner receives 110% of price (bank keeps 10%)
    uint256 public constant FLY_COST = 250_000; //     $0.25
    uint256 public constant CARD_CASH = 500_000; //    Hot Tip / SEC Fine: $0.50
    uint256 public constant PER_TILE = 100_000; //     Surprise Dividend / Upkeep Bill: $0.10 per tile owned
    uint8 public constant MAX_CHAIN = 3; //            Bull/Bear Market can chain into another Rumor at most 3 times
    uint16 public constant DAILY_ROLLS = 30; //        roll energy per player per UTC day (Double Down rolls are free)
    uint256 public constant SALARY = 500_000; //       $0.50 from the bank for passing or landing on START
    uint256 public constant REVEAL_WINDOW = 256; //    blocks; older rolls are forfeited

    // Rumor cards
    uint8 public constant CARD_HOT_TIP = 0;
    uint8 public constant CARD_SEC_FINE = 1;
    uint8 public constant CARD_DIVIDEND = 2;
    uint8 public constant CARD_UPKEEP = 3;
    uint8 public constant CARD_OPENING_BELL = 4;
    uint8 public constant CARD_BULL = 5;
    uint8 public constant CARD_BEAR = 6;
    uint8 public constant CARD_DOUBLE_DOWN = 7;

    IERC20Like public immutable usdc;
    IStockExchange public immutable exchange;
    address public admin;

    Tile[32] internal tiles;
    mapping(address => Player) public players;
    address[] public playerList;

    uint256 public bank; //          USDC owned by the game: takeover cuts, fines, Fly fees; pays cards and wheel wins
    uint256 public rollCooldown; //  seconds between rolls per player
    uint256 public seasonEnd; //     when the board resets (next Monday 00:00 UTC)
    uint256 public season;
    uint256 private nonce;
    bytes32 private seed; // randomness for the roll being revealed
    uint256 private locked = 1;

    /// Quick Play: a browser-held session key may play moves (never deposit/withdraw) for its player.
    struct Session {
        address player;
        uint64 expiry;
    }

    mapping(address => Session) public sessions; //    session key => player
    mapping(address => address) public sessionKeyOf; // player => current session key
    mapping(address => string) public nameOf; //        display names
    uint64 public constant MAX_SESSION = 7 days;

    // ---------------------------------------------------------------- events

    event Deposited(address indexed player, uint256 amount);
    event Withdrawn(address indexed player, uint256 amount);
    event Rolled(address indexed player, uint8 d1, uint8 d2, uint8 from, uint8 to);
    event Moved(address indexed player, uint8 from, uint8 to, uint8 reason); // reason: card id
    event Bought(address indexed player, uint8 indexed tile, uint256 price, uint256 stockAmount);
    event RentPaid(address indexed player, address indexed owner, uint8 indexed tile, uint256 amount);
    event TakenOver(address indexed player, address indexed previousOwner, uint8 indexed tile, uint256 paid, uint256 toOwner, uint256 toBank);
    event TollPaid(address indexed player, address indexed owner, uint8 indexed tile, uint256 paid, uint256 toPlayer, uint256 toOwner);
    event StockPaidOut(address indexed owner, uint8 indexed tile, address stock, uint256 amount);
    event RollCommitted(address indexed player, uint64 blockNumber);
    event RollForfeited(address indexed player, uint64 blockNumber);
    event Salary(address indexed player, uint256 amount);
    event CardDrawn(address indexed player, uint8 card, uint256 value);
    event WheelSpun(address indexed player, uint8 slot, int256 amount);
    event Flew(address indexed player, uint8 to);
    event BankPaid(address indexed player, uint256 amount);
    event PaidBank(address indexed player, uint256 amount);
    event TileHandedOver(address indexed player, address indexed owner, uint8 indexed tile);
    event TileSoldToBank(address indexed player, uint8 indexed tile, uint256 proceeds);
    event Busted(address indexed player, address indexed to, uint256 amount);
    event Passed(address indexed player, Pending what);
    event SeasonReset(uint256 indexed season, uint256 nextReset);
    event SessionStarted(address indexed player, address indexed key, uint64 expiry);
    event SessionEnded(address indexed player, address indexed key);
    event NameSet(address indexed player, string name);

    // ---------------------------------------------------------------- setup

    modifier lock() {
        require(locked == 1, "busy");
        locked = 2;
        _;
        locked = 1;
    }

    modifier onlyAdmin() {
        require(msg.sender == admin, "not admin");
        _;
    }

    /// @param stocks_ the 24 stock tokens in board order (3 per group, groups cheapest first)
    /// @param groupPrices_ starting tile price for each of the 8 groups, USDC 6 decimals
    constructor(IERC20Like usdc_, IStockExchange exchange_, address[24] memory stocks_, uint256[8] memory groupPrices_, uint256 rollCooldown_) {
        usdc = usdc_;
        exchange = exchange_;
        admin = msg.sender;
        rollCooldown = rollCooldown_;
        uint256 k;
        for (uint8 i = 0; i < SQUARES; i++) {
            if (kindOf(i) == Kind.Company) {
                uint256 p = groupPrices_[k / 3];
                tiles[i] = Tile({stock: stocks_[k], basePrice: p, price: p, owner: address(0), stockAmount: 0});
                k++;
            }
        }
        seasonEnd = nextMonday(block.timestamp);
        season = 1;
    }

    /// Board layout: corners START(0) WHEEL(8) SAFE(16) FLY(24); RUMOR at 4, 12, 20, 28; the rest are companies.
    function kindOf(uint8 sq) public pure returns (Kind) {
        if (sq == 0) return Kind.Start;
        if (sq == 8) return Kind.Wheel;
        if (sq == 16) return Kind.Safe;
        if (sq == 24) return Kind.Fly;
        if (sq % 8 == 4) return Kind.Rumor;
        return Kind.Company;
    }

    /// Next Monday 00:00 UTC strictly after `t`. (1 Jan 1970 was a Thursday, so Mondays fall 4 days into each
    /// epoch week; shifting by 3 days lines the week boundaries up with Mondays.)
    function nextMonday(uint256 t) public pure returns (uint256) {
        uint256 shift = 3 days;
        return ((t + shift) / 1 weeks + 1) * 1 weeks - shift;
    }

    // ---------------------------------------------------------------- money in / out

    function deposit(uint256 amount) external lock {
        _deposit(msg.sender, amount);
    }

    /// Deposit from the caller's USDC into `player`'s table balance (used by the testnet faucet).
    function depositFor(address player, uint256 amount) external lock {
        _deposit(player, amount);
    }

    function _deposit(address player, uint256 amount) internal {
        require(amount > 0, "amount");
        require(sessions[player].player == address(0), "session key");
        usdc.transferFrom(msg.sender, address(this), amount);
        Player storage p = players[player];
        if (!p.joined) {
            p.joined = true;
            playerList.push(player);
        }
        p.balance += amount;
        p.netIn += int256(amount);
        p.out = false;
        emit Deposited(player, amount);
    }

    // ---------------------------------------------------------------- quick play (session keys)

    /// Sign once: `key` (kept in the browser) may roll, buy, take over, fly, pass and settle for you until `expiry`.
    /// It can never deposit or withdraw. ETH sent along is forwarded to the key to pay its gas.
    function startSession(address key, uint64 expiry, string calldata name) external payable lock {
        require(key != address(0) && key != msg.sender, "key");
        require(sessions[msg.sender].player == address(0), "keys can't start sessions");
        require(!players[key].joined, "key is a player");
        require(sessions[key].player == address(0) || sessions[key].player == msg.sender, "key taken");
        require(expiry > block.timestamp && expiry <= block.timestamp + MAX_SESSION, "expiry");
        address old = sessionKeyOf[msg.sender];
        if (old != address(0) && old != key) delete sessions[old];
        sessions[key] = Session({player: msg.sender, expiry: expiry});
        sessionKeyOf[msg.sender] = key;
        emit SessionStarted(msg.sender, key, expiry);
        if (bytes(name).length > 0) _setName(msg.sender, name);
        if (msg.value > 0) {
            (bool ok,) = payable(key).call{value: msg.value}("");
            require(ok, "gas transfer");
        }
    }

    /// Ends the session. Callable by the player or by the key itself.
    function endSession() external {
        address player = sessions[msg.sender].player != address(0) ? sessions[msg.sender].player : msg.sender;
        address key = sessionKeyOf[player];
        require(key != address(0), "no session");
        delete sessions[key];
        delete sessionKeyOf[player];
        emit SessionEnded(player, key);
    }

    function setName(string calldata name) external {
        _setName(_player(), name);
    }

    function _setName(address player, string calldata name) internal {
        require(bytes(name).length <= 20, "name too long");
        nameOf[player] = name;
        emit NameSet(player, name);
    }

    /// The player this call acts for: the session's player if called by a live session key, else the caller.
    function _player() internal view returns (address) {
        Session memory s = sessions[msg.sender];
        if (s.player != address(0) && s.expiry >= block.timestamp) return s.player;
        require(s.player == address(0), "session expired");
        return msg.sender;
    }

    function withdraw(uint256 amount) external lock {
        Player storage p = players[msg.sender];
        require(p.pending != Pending.RentDebt && p.pending != Pending.BankDebt, "settle debt first");
        require(p.rollBlock == 0, "roll in progress");
        require(p.balance >= amount, "balance");
        p.balance -= amount;
        p.netIn -= int256(amount);
        usdc.transfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// Anyone can top up the bank (it pays Hot Tips, Dividends and wheel wins).
    function fundBank(uint256 amount) external lock {
        usdc.transferFrom(msg.sender, address(this), amount);
        bank += amount;
    }

    function withdrawBank(uint256 amount, address to) external onlyAdmin lock {
        require(bank >= amount, "bank");
        bank -= amount;
        usdc.transfer(to, amount);
    }

    function setRollCooldown(uint256 s) external onlyAdmin {
        rollCooldown = s;
    }

    function setAdmin(address a) external onlyAdmin {
        admin = a;
    }

    // ---------------------------------------------------------------- playing

    /// Step 1 of a roll: uses one roll of today's energy and commits to this block. The dice are not known yet.
    function roll() external lock {
        address me = _player();
        _maybeReset();
        Player storage p = players[me];
        require(p.joined, "deposit first");
        require(!p.out, "out: deposit again");
        require(p.rollBlock == 0, "reveal first");
        require(p.pending != Pending.RentDebt && p.pending != Pending.BankDebt, "settle debt first");
        if (p.pending != Pending.None) {
            emit Passed(me, p.pending);
            p.pending = Pending.None;
            p.creditor = address(0);
        }
        if (p.bonusRoll) {
            p.bonusRoll = false;
        } else {
            require(block.timestamp >= uint256(p.lastRoll) + rollCooldown, "cooldown");
            uint32 day = uint32(block.timestamp / 1 days);
            if (p.rollDay != day) {
                p.rollDay = day;
                p.rollsToday = 0;
            }
            require(p.rollsToday < DAILY_ROLLS, "no rolls left today");
            p.rollsToday++;
        }
        p.lastRoll = uint40(block.timestamp);
        p.rollBlock = uint64(block.number);
        emit RollCommitted(me, uint64(block.number));
    }

    /// Step 2: applies a committed roll once its block is sealed. Anyone may call it for anyone.
    function reveal(address player) external lock {
        _maybeReset();
        Player storage p = players[player];
        uint64 rb = p.rollBlock;
        require(rb != 0, "no roll");
        require(block.number > rb, "wait a block");
        p.rollBlock = 0;
        bytes32 h = blockhash(rb);
        if (h == bytes32(0) || block.number - rb > REVEAL_WINDOW) {
            emit RollForfeited(player, rb);
            return;
        }
        seed = keccak256(abi.encode(h, player, rb));
        uint256 r = _rand();
        uint8 d1 = uint8(r % 6) + 1;
        uint8 d2 = uint8((r >> 16) % 6) + 1;
        uint8 from = p.pos;
        uint256 to = uint256(from) + d1 + d2;
        p.pos = uint8(to % SQUARES);
        emit Rolled(player, d1, d2, from, p.pos);
        if (to >= SQUARES) _paySalary(p, player);
        _land(player, 0);
    }

    function _paySalary(Player storage p, address who) internal {
        uint256 pay = SALARY > bank ? bank : SALARY;
        if (pay == 0) return;
        bank -= pay;
        p.balance += pay;
        emit Salary(who, pay);
    }

    function buy() external lock {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.Buy, "nothing to buy");
        Tile storage t = tiles[p.pendingTile];
        require(t.owner == address(0), "taken");
        uint256 cost = t.price;
        require(p.balance >= cost, "balance");
        p.balance -= cost;
        p.pending = Pending.None;
        usdc.approve(address(exchange), cost);
        uint256 got = exchange.buy(t.stock, cost);
        t.owner = me;
        t.stockAmount = got;
        p.tilesOwned++;
        p.stockValue += cost;
        emit Bought(me, p.pendingTile, cost, got);
    }

    /// Take the tile over for 120% of its price. The previous owner walks away with the stock they bought plus 10%
    /// of the price in cash, the bank keeps 10%, and the remaining 100% buys fresh stock for you inside the tile.
    /// So every owner always holds stock worth what the tile cost, and nobody is left holding an inflated tile.
    function takeover() external lock {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.Takeover, "nothing to take over");
        uint8 idx = p.pendingTile;
        Tile storage t = tiles[idx];
        address prev = t.owner;
        require(prev != address(0) && prev != me && prev == p.creditor, "owner changed");
        uint256 price = t.price;
        uint256 cost = (price * TAKEOVER_BPS) / 10_000;
        uint256 premium = (price * (OWNER_BPS - 10_000)) / 10_000;
        require(p.balance >= cost, "balance");
        p.balance -= cost;
        p.pending = Pending.None;
        p.creditor = address(0);
        // previous owner: their stock + 10%
        uint256 oldAmt = t.stockAmount;
        if (oldAmt > 0) IERC20Like(t.stock).transfer(prev, oldAmt);
        emit StockPaidOut(prev, idx, t.stock, oldAmt);
        players[prev].balance += premium;
        players[prev].tilesOwned--;
        bank += cost - price - premium;
        // new owner: the price buys fresh stock
        usdc.approve(address(exchange), price);
        t.stockAmount = exchange.buy(t.stock, price);
        t.owner = me;
        p.tilesOwned++;
        p.stockValue += price;
        emit TakenOver(me, prev, idx, cost, premium, cost - price - premium);
    }

    function fly(uint8 target) external lock {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.Fly, "not on Fly Anywhere");
        require(target < SQUARES && kindOf(target) == Kind.Company, "company tiles only");
        require(p.balance >= FLY_COST, "balance");
        p.balance -= FLY_COST;
        bank += FLY_COST;
        p.pending = Pending.None;
        uint8 from = p.pos;
        p.pos = target;
        emit Flew(me, target);
        emit Moved(me, from, target, 255);
        _land(me, 0);
    }

    function pass() external {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.Buy || p.pending == Pending.Takeover || p.pending == Pending.Fly, "nothing to pass");
        emit Passed(me, p.pending);
        p.pending = Pending.None;
        p.creditor = address(0);
    }

    /// Could not pay rent: hand one of your tiles (your choice) to the owner you owe. That settles the rent.
    function settleRentWithTile(uint8 idx) external lock {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.RentDebt, "no rent debt");
        Tile storage t = tiles[idx];
        require(t.owner == me, "not your tile");
        address creditor = p.creditor;
        t.owner = creditor;
        p.tilesOwned--;
        players[creditor].tilesOwned++;
        _lessValue(p, t.price);
        players[creditor].stockValue += t.price;
        _clearDebt(p);
        emit TileHandedOver(me, creditor, idx);
    }

    /// Could not pay a fine or wheel loss: sell one of your tiles (your choice) to the bank. The tile's stock is
    /// sold, the money covers the debt, the rest stays in your balance, and the tile becomes free for anyone.
    function settleBankDebtWithTile(uint8 idx) external lock {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.BankDebt, "no bank debt");
        Tile storage t = tiles[idx];
        require(t.owner == me, "not your tile");
        _lessValue(p, t.price);
        uint256 proceeds = _releaseTile(idx);
        p.tilesOwned--;
        p.balance += proceeds;
        emit TileSoldToBank(me, idx, proceeds);
        if (p.balance >= p.debt) {
            p.balance -= p.debt;
            bank += p.debt;
            emit PaidBank(me, p.debt);
            _clearDebt(p);
        } else if (p.tilesOwned == 0) {
            _bust(p, me, address(0));
        }
    }

    /// Pay a pending rent or bank debt from your balance (for example after depositing more).
    function payDebt() external lock {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.RentDebt || p.pending == Pending.BankDebt, "no debt");
        require(p.balance >= p.debt, "balance");
        if (p.pending == Pending.RentDebt) {
            uint256 d = p.debt;
            address owner = p.creditor;
            uint8 sq = p.pendingTile;
            _clearDebt(p);
            _payToll(p, me, owner, sq, d);
        } else {
            p.balance -= p.debt;
            bank += p.debt;
            emit PaidBank(me, p.debt);
            _clearDebt(p);
        }
    }

    /// A debt is pending but you no longer have any tiles (e.g. after a reset): pay what you have and go out.
    function settleWithoutTiles() external lock {
        address me = _player();
        Player storage p = players[me];
        require(p.pending == Pending.RentDebt || p.pending == Pending.BankDebt, "no debt");
        require(p.tilesOwned == 0, "use a tile");
        _bust(p, me, p.pending == Pending.RentDebt ? p.creditor : address(0));
    }

    /// Anyone can trigger the Monday reset once it is due (roll() also triggers it).
    function resetSeason() external lock {
        require(block.timestamp >= seasonEnd, "not yet");
        _maybeReset();
    }

    // ---------------------------------------------------------------- landing logic

    function _land(address who, uint8 depth) internal {
        Player storage p = players[who];
        uint8 sq = p.pos;
        Kind k = kindOf(sq);
        if (k == Kind.Company) {
            Tile storage t = tiles[sq];
            if (t.owner == address(0)) {
                p.pending = Pending.Buy;
                p.pendingTile = sq;
            } else if (t.owner != who) {
                uint256 rent = (t.price * TOLL_BPS) / 10_000;
                if (p.balance >= rent) {
                    _payToll(p, who, t.owner, sq, rent);
                } else if (p.tilesOwned > 0) {
                    p.pending = Pending.RentDebt;
                    p.pendingTile = sq;
                    p.creditor = t.owner;
                    p.debt = rent;
                } else {
                    _bust(p, who, t.owner);
                }
            }
        } else if (k == Kind.Rumor) {
            if (depth < MAX_CHAIN) _drawCard(who, depth);
        } else if (k == Kind.Wheel) {
            _spinWheel(who);
        } else if (k == Kind.Fly) {
            p.pending = Pending.Fly;
            p.pendingTile = sq;
        }
        // Start and Safe: nothing happens
    }

    /// Landing on someone's tile: the toll buys that company's stock. 80% goes to the lander, 20% to the owner,
    /// straight to their wallets. Then the lander may take the tile over.
    function _payToll(Player storage p, address who, address owner, uint8 sq, uint256 amount) internal {
        Tile storage t = tiles[sq];
        p.balance -= amount;
        usdc.approve(address(exchange), amount);
        uint256 got = exchange.buy(t.stock, amount);
        uint256 cut = ownsSet(owner, sq) ? SET_CUT_BPS : OWNER_CUT_BPS;
        uint256 toOwner = (got * cut) / 10_000;
        IERC20Like(t.stock).transfer(owner, toOwner);
        IERC20Like(t.stock).transfer(who, got - toOwner);
        uint256 ownerValue = (amount * cut) / 10_000;
        players[owner].stockValue += ownerValue;
        p.stockValue += amount - ownerValue;
        emit RentPaid(who, owner, sq, amount);
        emit TollPaid(who, owner, sq, amount, got - toOwner, toOwner);
        p.pending = Pending.Takeover;
        p.pendingTile = sq;
        p.creditor = owner; // the takeover offer is only valid against this owner
    }

    /// Company squares come in 8 sectors of 3, in board order. Returns the 3 squares of `sq`'s sector.
    function sectorSquares(uint8 sq) public pure returns (uint8[3] memory out) {
        uint256 ci = uint256(sq) - uint256(sq) / 4 - 1; // company index 0..23
        uint256 first = (ci / 3) * 3;
        for (uint256 j = 0; j < 3; j++) {
            uint256 c = first + j;
            out[j] = uint8(c + c / 3 + 1);
        }
    }

    /// True if `who` owns every tile of the sector that `sq` belongs to.
    function ownsSet(address who, uint8 sq) public view returns (bool) {
        uint8[3] memory q = sectorSquares(sq);
        return tiles[q[0]].owner == who && tiles[q[1]].owner == who && tiles[q[2]].owner == who;
    }

    function _lessValue(Player storage p, uint256 v) internal {
        p.stockValue = p.stockValue > v ? p.stockValue - v : 0;
    }

    function _drawCard(address who, uint8 depth) internal {
        Player storage p = players[who];
        uint256 r = _rand();
        uint8 card = uint8(r % 8);
        if (card == CARD_HOT_TIP) {
            emit CardDrawn(who, card, CARD_CASH);
            _bankPays(p, who, CARD_CASH);
        } else if (card == CARD_SEC_FINE) {
            emit CardDrawn(who, card, CARD_CASH);
            _playerPaysBank(p, who, CARD_CASH);
        } else if (card == CARD_DIVIDEND) {
            uint256 amt = PER_TILE * p.tilesOwned;
            emit CardDrawn(who, card, amt);
            _bankPays(p, who, amt);
        } else if (card == CARD_UPKEEP) {
            uint256 amt = PER_TILE * p.tilesOwned;
            emit CardDrawn(who, card, amt);
            _playerPaysBank(p, who, amt);
        } else if (card == CARD_OPENING_BELL) {
            emit CardDrawn(who, card, 0);
            uint8 from = p.pos;
            p.pos = 0;
            emit Moved(who, from, 0, card);
            _paySalary(p, who);
        } else if (card == CARD_BULL || card == CARD_BEAR) {
            uint8 steps = uint8((r >> 16) % 6) + 1;
            emit CardDrawn(who, card, steps);
            uint8 from = p.pos;
            p.pos = card == CARD_BULL ? uint8((uint256(from) + steps) % SQUARES) : uint8((uint256(from) + SQUARES - steps) % SQUARES);
            emit Moved(who, from, p.pos, card);
            if (card == CARD_BULL && uint256(from) + steps >= SQUARES) _paySalary(p, who);
            _land(who, depth + 1);
        } else {
            emit CardDrawn(who, card, 0);
            p.bonusRoll = true;
        }
    }

    function _spinWheel(address who) internal {
        Player storage p = players[who];
        uint8 slot = uint8(_rand() % 7);
        int256 amount = wheelSlot(slot);
        emit WheelSpun(who, slot, amount);
        if (amount > 0) _bankPays(p, who, uint256(amount));
        else if (amount < 0) _playerPaysBank(p, who, uint256(-amount));
    }

    /// Wheel slots: +$1, +$0.50, +$0.25, $0, -$0.25, -$0.50, -$1
    function wheelSlot(uint8 slot) public pure returns (int256) {
        int256[7] memory s = [int256(1_000_000), 500_000, 250_000, 0, -250_000, -500_000, -1_000_000];
        return s[slot];
    }

    // ---------------------------------------------------------------- money helpers

    function _bankPays(Player storage p, address who, uint256 amt) internal {
        uint256 pay = amt > bank ? bank : amt;
        if (pay == 0) return;
        bank -= pay;
        p.balance += pay;
        emit BankPaid(who, pay);
    }

    function _playerPaysBank(Player storage p, address who, uint256 amt) internal {
        if (amt == 0) return;
        if (p.balance >= amt) {
            p.balance -= amt;
            bank += amt;
            emit PaidBank(who, amt);
        } else if (p.tilesOwned > 0) {
            p.pending = Pending.BankDebt;
            p.debt = amt;
        } else {
            _bust(p, who, address(0));
        }
    }

    /// Pays the whole balance to `to` (or the bank when `to` is zero) and marks the player out.
    function _bust(Player storage p, address who, address to) internal {
        uint256 all = p.balance;
        p.balance = 0;
        if (to == address(0)) bank += all;
        else players[to].balance += all;
        p.out = true;
        _clearDebt(p);
        emit Busted(who, to, all);
    }

    function _clearDebt(Player storage p) internal {
        p.pending = Pending.None;
        p.debt = 0;
        p.creditor = address(0);
    }

    /// Sells the tile's stock back for USDC (kept by this contract) and frees the tile. Returns USDC received.
    function _releaseTile(uint8 idx) internal returns (uint256 proceeds) {
        Tile storage t = tiles[idx];
        uint256 amt = t.stockAmount;
        t.owner = address(0);
        t.price = t.basePrice;
        t.stockAmount = 0;
        if (amt > 0) {
            IERC20Like(t.stock).approve(address(exchange), amt);
            proceeds = exchange.sell(t.stock, amt);
        }
    }

    function _maybeReset() internal {
        if (block.timestamp < seasonEnd) return;
        for (uint8 i = 0; i < SQUARES; i++) {
            Tile storage t = tiles[i];
            if (t.owner != address(0)) {
                address o = t.owner;
                uint256 amt = t.stockAmount;
                players[o].tilesOwned--;
                t.owner = address(0);
                t.stockAmount = 0;
                if (amt > 0) IERC20Like(t.stock).transfer(o, amt); // owners keep their stock
            }
            t.price = t.basePrice;
        }
        season++;
        seasonEnd = nextMonday(block.timestamp);
        emit SeasonReset(season, seasonEnd);
    }

    function _rand() internal returns (uint256) {
        return uint256(keccak256(abi.encode(seed, nonce++)));
    }

    // ---------------------------------------------------------------- views

    function getTile(uint8 idx) external view returns (Tile memory) {
        return tiles[idx];
    }

    function getBoard() external view returns (Tile[32] memory out) {
        for (uint8 i = 0; i < SQUARES; i++) out[i] = tiles[i];
    }

    function playerCount() external view returns (uint256) {
        return playerList.length;
    }

    /// Paged list of players for the UI.
    function getPlayers(uint256 offset, uint256 limit) external view returns (address[] memory addrs, Player[] memory ps) {
        uint256 n = playerList.length;
        if (offset > n) offset = n;
        uint256 end = offset + limit > n ? n : offset + limit;
        addrs = new address[](end - offset);
        ps = new Player[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            addrs[i - offset] = playerList[i];
            ps[i - offset] = players[playerList[i]];
        }
    }

    function getNames(address[] calldata who) external view returns (string[] memory out) {
        out = new string[](who.length);
        for (uint256 i = 0; i < who.length; i++) out[i] = nameOf[who[i]];
    }

    function rollsLeft(address who) external view returns (uint256) {
        Player storage p = players[who];
        if (p.rollDay != uint32(block.timestamp / 1 days)) return DAILY_ROLLS;
        return DAILY_ROLLS - p.rollsToday;
    }

    function getPlayer(address who) external view returns (Player memory) {
        return players[who];
    }
}
