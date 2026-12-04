// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract AgentVault {
    address public immutable owner;
    address public operator;
    uint256 public dailyLimit;
    uint256 public paymentLimit;
    mapping(address => bool) public allowed;
    mapping(bytes32 => bool) public paid;
    mapping(uint256 => uint256) public spent;

    error Unauthorized();
    error InvalidPayment();
    error TransferFailed();
    event PolicyUpdated(address indexed operator, uint256 dailyLimit, uint256 paymentLimit);
    event RecipientUpdated(address indexed recipient, bool allowed);
    event Payment(bytes32 indexed paymentId, address indexed recipient, uint256 amount);
    event Withdrawal(uint256 amount);

    constructor(address owner_) {
        if (owner_ == address(0)) revert Unauthorized();
        owner = owner_;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    receive() external payable {}

    function setPolicy(address operator_, uint256 daily, uint256 perPayment) external onlyOwner {
        if (perPayment > daily) revert InvalidPayment();
        operator = operator_;
        dailyLimit = daily;
        paymentLimit = perPayment;
        emit PolicyUpdated(operator_, daily, perPayment);
    }

    function setRecipient(address recipient, bool enabled) external onlyOwner {
        if (recipient == address(0)) revert InvalidPayment();
        allowed[recipient] = enabled;
        emit RecipientUpdated(recipient, enabled);
    }

    function pay(bytes32 paymentId, address payable recipient, uint256 amount) external {
        if (msg.sender != operator) revert Unauthorized();
        uint256 day = block.timestamp / 1 days;
        if (!allowed[recipient] || paymentId == bytes32(0) || paid[paymentId] ||
            amount == 0 || amount > paymentLimit || spent[day] + amount > dailyLimit ||
            amount > address(this).balance) revert InvalidPayment();
        paid[paymentId] = true;
        spent[day] += amount;
        (bool success,) = recipient.call{value: amount}("");
        if (!success) revert TransferFailed();
        emit Payment(paymentId, recipient, amount);
    }

    function withdraw(uint256 amount) external onlyOwner {
        if (amount == 0 || amount > address(this).balance) revert InvalidPayment();
        (bool success,) = payable(owner).call{value: amount}("");
        if (!success) revert TransferFailed();
        emit Withdrawal(amount);
    }
}
