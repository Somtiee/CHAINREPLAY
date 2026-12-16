// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title VaultV2Fixed
/// @notice Corrected vault for CHAINREPLAY ReleaseGuard. Allows both partial and full withdrawals within
///         the caller's recorded balance, keeps `totalDeposits` in sync with the contract balance, and
///         updates state before the external value transfer.
contract VaultV2Fixed {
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
        if (amount > balance) revert WithdrawalNotAllowed(amount, balance);

        balanceOf[msg.sender] = balance - amount;
        totalDeposits -= amount;

        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }
}
