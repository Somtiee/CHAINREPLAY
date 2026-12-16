// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestBase} from "./utils/TestBase.sol";
import {VaultV1} from "../src/VaultV1.sol";

/// @notice Demonstrates the deliberate VaultV1 bug in isolation: partial withdrawal works, full withdrawal locks funds.
contract VaultV1Test is TestBase {
    VaultV1 internal vault;
    address internal constant ALICE = address(0xA11CE);

    function setUp() public {
        vault = new VaultV1();
        vm.deal(ALICE, 10 ether);
    }

    function testDepositRecordsBalance() public {
        vm.prank(ALICE);
        vault.deposit{value: 1 ether}();

        assertEq(vault.balanceOf(ALICE), 1 ether);
        assertEq(vault.totalDeposits(), 1 ether);
        assertEq(address(vault).balance, 1 ether);
    }

    function testDepositRejectsZeroValue() public {
        vm.prank(ALICE);
        vm.expectRevert(VaultV1.ZeroAmount.selector);
        vault.deposit{value: 0}();
    }

    function testPartialWithdrawalWorks() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vault.withdraw(0.4 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 0.6 ether);
        assertEq(vault.totalDeposits(), 0.6 ether);
    }

    function testFullWithdrawalReverts_V1_BUG() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(abi.encodeWithSelector(VaultV1.WithdrawalNotAllowed.selector, 1 ether, 1 ether));
        vault.withdraw(1 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 1 ether);
        assertEq(address(vault).balance, 1 ether);
    }

    function testRepeatedPartialWithdrawalsCannotDrainLastWei_V1_BUG() public {
        vm.prank(ALICE);
        vault.deposit{value: 1 ether}();

        vm.startPrank(ALICE);
        vault.withdraw(0.9 ether);
        vault.withdraw(0.09 ether);
        vm.expectRevert(abi.encodeWithSelector(VaultV1.WithdrawalNotAllowed.selector, 0.01 ether, 0.01 ether));
        vault.withdraw(0.01 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 0.01 ether);
    }

    function testWithdrawRejectsZeroAmount() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(VaultV1.ZeroAmount.selector);
        vault.withdraw(0);
        vm.stopPrank();
    }
}
