// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title VaultV1 (INTENTIONALLY VULNERABLE DEMO FIXTURE)
/// @notice Minimal MEC/ETH deposit vault used as the CHAINREPLAY baseline failure fixture.
/// @dev INTENTIONAL BUG: `withdraw` rejects withdrawing the entire recorded balance because the guard is
///      `balance <= amount` instead of `amount > balance`. A depositor can never withdraw their last wei,
///      so funds are permanently locked. Do not deploy to a public network. Local/demo testnet use only,
///      with explicit owner authorization and a security review.
contract VaultV1 {
    mapping(address => uint256) public balanceOf;
    uint256 public totalDeposits;

    event Deposited(address indexed account, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);

    error ZeroAmount();
    error WithdrawalNotAllowed(uint256 requested, uint256 available);
    error TransferFailed();

    function deposit() external payable {
        if (msg.value == 0) revert ZeroAmount();
        balanceOf[msg.sender] += msg.value;
        totalDeposits += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        uint256 balance = balanceOf[msg.sender];
        // INTENTIONAL BUG: rejects `amount == balance`, locking every depositor's final wei forever.
        if (balance <= amount) revert WithdrawalNotAllowed(amount, balance);

        balanceOf[msg.sender] = balance - amount;
        totalDeposits -= amount;

        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }
}
